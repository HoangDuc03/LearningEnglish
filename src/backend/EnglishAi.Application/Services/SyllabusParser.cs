using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Services;

public static partial class SyllabusParser
{
    private static readonly HashSet<string> AllowedQuestionTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "mcq",
        "multiple_matching",
        "mc_cloze",
        "open_cloze",
        "word_formation",
        "key_word_transformation",
        "gap_fill",
        "matching",
        "guided_email",
        "story",
        "essay",
        "article",
        "report",
        "review",
        "proposal",
        "monologue",
        "dialogue_qa"
    };

    private static readonly HashSet<string> McqOptionTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "mcq",
        "mc_cloze"
    };

    private static readonly HashSet<string> ClozeGapTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "open_cloze",
        "word_formation",
        "key_word_transformation",
        "gap_fill"
    };

    public static ParseSyllabusResponse Parse(SyllabusFormat format, string? content)
    {
        var errors = new List<SyllabusParseErrorDto>();
        if (string.IsNullOrWhiteSpace(content))
        {
            errors.Add(new SyllabusParseErrorDto(1, "content", "EMPTY_CONTENT", "Syllabus content must not be empty."));
            return new ParseSyllabusResponse(false, null, errors);
        }

        if (Encoding.UTF8.GetByteCount(content) > 2 * 1024 * 1024)
        {
            errors.Add(new SyllabusParseErrorDto(null, "content", "PAYLOAD_TOO_LARGE", "Syllabus content exceeds 2 MB UTF-8 limit."));
            return new ParseSyllabusResponse(false, null, errors);
        }

        content = content.TrimStart('\uFEFF');
        if (string.IsNullOrWhiteSpace(content))
        {
            errors.Add(new SyllabusParseErrorDto(1, "content", "EMPTY_CONTENT", "Syllabus content must not be empty."));
            return new ParseSyllabusResponse(false, null, errors);
        }

        return format switch
        {
            SyllabusFormat.Json => ParseJson(content),
            SyllabusFormat.Markdown => ParseMarkdown(content),
            SyllabusFormat.Csv => ParseCsv(content),
            _ => new ParseSyllabusResponse(
                false,
                null,
                [new SyllabusParseErrorDto(null, "format", "INVALID_FORMAT", $"Unsupported syllabus format '{format}'.")])
        };
    }

    public static (string? RawSampleContent, string? Mode) ExtractTemplateMetadata(SyllabusTemplate template)
    {
        if (string.IsNullOrWhiteSpace(template.BlueprintJson))
        {
            return (null, null);
        }

        try
        {
            using var doc = JsonDocument.Parse(template.BlueprintJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (template.BlueprintJson, null);
            }

            string? rawSample = null;
            string? mode = null;
            if (doc.RootElement.TryGetProperty("rawSampleContent", out var rawProp) &&
                rawProp.ValueKind == JsonValueKind.String)
            {
                rawSample = rawProp.GetString();
            }

            if (doc.RootElement.TryGetProperty("mode", out var modeProp) &&
                modeProp.ValueKind == JsonValueKind.String)
            {
                mode = modeProp.GetString();
            }

            return (rawSample ?? template.BlueprintJson, mode);
        }
        catch
        {
            return (template.BlueprintJson, null);
        }
    }

    private static ParseSyllabusResponse ParseJson(string content)
    {
        var errors = new List<SyllabusParseErrorDto>();
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(content, new JsonDocumentOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow
            });
        }
        catch (JsonException ex)
        {
            var line = ex.LineNumber.HasValue ? (int?)(ex.LineNumber.Value + 1) : null;
            errors.Add(new SyllabusParseErrorDto(line, "content", "INVALID_JSON", ex.Message));
            return new ParseSyllabusResponse(false, null, errors);
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                errors.Add(new SyllabusParseErrorDto(1, "root", "INVALID_JSON_ROOT", "Syllabus JSON root must be an object."));
                return new ParseSyllabusResponse(false, null, errors);
            }

            var title = GetOptionalString(root, "title")?.Trim() ?? string.Empty;
            ValidateTitle(title, null, errors);

            var cefrStr = GetOptionalString(root, "cefrLevel")?.Trim();
            var cefrLevel = ValidateCefr(cefrStr, null, errors);

            int? recommendedDuration = null;
            if (root.TryGetProperty("recommendedDurationMinutes", out var durProp) &&
                durProp.ValueKind != JsonValueKind.Null)
            {
                if (durProp.ValueKind == JsonValueKind.Number && durProp.TryGetInt32(out var durVal))
                {
                    if (durVal is < 5 or > 240)
                    {
                        errors.Add(new SyllabusParseErrorDto(null, "recommendedDurationMinutes", "DURATION_OUT_OF_RANGE",
                            "recommendedDurationMinutes must be between 5 and 240."));
                    }
                    else
                    {
                        recommendedDuration = durVal;
                    }
                }
                else
                {
                    errors.Add(new SyllabusParseErrorDto(null, "recommendedDurationMinutes", "INVALID_DURATION",
                        "recommendedDurationMinutes must be an integer between 5 and 240."));
                }
            }

            var units = new List<SyllabusUnitDto>();
            var seenUnitCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            if (!root.TryGetProperty("units", out var unitsProp) || unitsProp.ValueKind != JsonValueKind.Array)
            {
                errors.Add(new SyllabusParseErrorDto(null, "units", "REQUIRED_FIELD", "units array is required."));
                return new ParseSyllabusResponse(false, null, errors);
            }

            var unitIdx = 0;
            foreach (var unitEl in unitsProp.EnumerateArray())
            {
                if (unitEl.ValueKind != JsonValueKind.Object)
                {
                    errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}]", "INVALID_UNIT", "Each unit must be an object."));
                    unitIdx++;
                    continue;
                }

                var unitCode = GetOptionalString(unitEl, "unitCode")?.Trim() ?? string.Empty;
                var topic = GetOptionalString(unitEl, "topic")?.Trim() ?? string.Empty;

                if (string.IsNullOrWhiteSpace(unitCode))
                {
                    errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}].unitCode", "REQUIRED_FIELD", "unitCode is required."));
                }
                else if (!seenUnitCodes.Add(unitCode))
                {
                    errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}].unitCode", "DUPLICATE_UNIT_CODE", $"Duplicate unitCode '{unitCode}'."));
                }

                if (string.IsNullOrWhiteSpace(topic))
                {
                    errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}].topic", "REQUIRED_FIELD", "topic is required."));
                }

                var objectives = GetStringArray(unitEl, "objectives");
                int? targetQuestionCount = null;
                if (unitEl.TryGetProperty("targetQuestionCount", out var tqcProp) && tqcProp.ValueKind != JsonValueKind.Null)
                {
                    if (tqcProp.ValueKind == JsonValueKind.Number && tqcProp.TryGetInt32(out var tqcVal) && tqcVal is >= 1 and <= 20)
                    {
                        targetQuestionCount = tqcVal;
                    }
                    else
                    {
                        errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}].targetQuestionCount", "INVALID_TARGET_COUNT",
                            "targetQuestionCount must be an integer between 1 and 20."));
                    }
                }

                var questions = new List<SyllabusQuestionDto>();
                if (unitEl.TryGetProperty("questions", out var qArr) && qArr.ValueKind == JsonValueKind.Array)
                {
                    var qIdx = 0;
                    foreach (var qEl in qArr.EnumerateArray())
                    {
                        if (qEl.ValueKind != JsonValueKind.Object)
                        {
                            errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}].questions[{qIdx}]", "INVALID_QUESTION",
                                "Question entry must be an object."));
                            qIdx++;
                            continue;
                        }

                        var rawQuestion = new RawQuestionInput
                        {
                            Line = null,
                            FieldPrefix = $"units[{unitIdx}].questions[{qIdx}].",
                            QuestionId = GetOptionalString(qEl, "questionId"),
                            Skill = GetOptionalString(qEl, "skill"),
                            Type = GetOptionalString(qEl, "type"),
                            Prompt = GetOptionalString(qEl, "prompt"),
                            Passage = GetOptionalString(qEl, "passage"),
                            AudioScript = GetOptionalString(qEl, "audioScript"),
                            AudioGroupId = GetOptionalString(qEl, "audioGroupId"),
                            Options = GetStringArray(qEl, "options"),
                            CorrectOptionIndex = GetOptionalInt(qEl, "correctOptionIndex", out var badCorrectIdx),
                            HasInvalidCorrectOptionIndex = badCorrectIdx,
                            AcceptedAnswers = GetStringArray(qEl, "acceptedAnswers"),
                            MinWords = GetOptionalInt(qEl, "minWords", out _),
                            MaxWords = GetOptionalInt(qEl, "maxWords", out _),
                            DialogueTurns = GetOptionalInt(qEl, "dialogueTurns", out _),
                            Explanation = GetOptionalString(qEl, "explanation")
                        };

                        var validated = ValidateQuestion(rawQuestion, errors);
                        if (validated is not null)
                        {
                            questions.Add(validated);
                        }

                        qIdx++;
                    }
                }

                if (questions.Count == 0 && objectives.Count == 0)
                {
                    errors.Add(new SyllabusParseErrorDto(null, $"units[{unitIdx}]", "EMPTY_UNIT",
                        "Each unit must contain at least one question or at least one learning objective."));
                }

                units.Add(new SyllabusUnitDto(unitCode, topic, objectives, targetQuestionCount, questions));
                unitIdx++;
            }

            if (units.Count == 0)
            {
                errors.Add(new SyllabusParseErrorDto(null, "units", "EMPTY_UNITS", "At least one unit is required."));
            }

            if (errors.Count > 0)
            {
                return new ParseSyllabusResponse(false, null, errors);
            }

            var mode = DetermineMode(units);
            var duration = recommendedDuration ?? EstimateBlueprintDuration(cefrLevel, units);
            var blueprint = new SyllabusBlueprintDto(title, cefrLevel, duration, mode, units);
            return new ParseSyllabusResponse(true, blueprint, errors);
        }
    }

    private static ParseSyllabusResponse ParseMarkdown(string content)
    {
        var errors = new List<SyllabusParseErrorDto>();
        var lines = content.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');

        string title = string.Empty;
        string? cefrRaw = null;
        int? recommendedDuration = null;
        var lineIndex = 0;

        // Parse optional YAML front-matter
        if (lines.Length > 0 && lines[0].Trim() == "---")
        {
            lineIndex = 1;
            var closed = false;
            while (lineIndex < lines.Length)
            {
                var lineNum = lineIndex + 1;
                var raw = lines[lineIndex].Trim();
                lineIndex++;
                if (raw == "---")
                {
                    closed = true;
                    break;
                }

                if (string.IsNullOrWhiteSpace(raw))
                {
                    continue;
                }

                var colonIdx = raw.IndexOf(':');
                if (colonIdx <= 0)
                {
                    errors.Add(new SyllabusParseErrorDto(lineNum, "frontmatter", "INVALID_FRONTMATTER",
                        "Invalid front-matter line. Expected 'key: value'."));
                    continue;
                }

                var key = raw[..colonIdx].Trim();
                var val = raw[(colonIdx + 1)..].Trim();

                if (key.Equals("title", StringComparison.OrdinalIgnoreCase))
                {
                    title = val;
                }
                else if (key.Equals("cefrLevel", StringComparison.OrdinalIgnoreCase))
                {
                    cefrRaw = val;
                }
                else if (key.Equals("recommendedDurationMinutes", StringComparison.OrdinalIgnoreCase))
                {
                    if (int.TryParse(val, out var dur) && dur is >= 5 and <= 240)
                    {
                        recommendedDuration = dur;
                    }
                    else
                    {
                        errors.Add(new SyllabusParseErrorDto(lineNum, "recommendedDurationMinutes", "DURATION_OUT_OF_RANGE",
                            "recommendedDurationMinutes must be an integer between 5 and 240."));
                    }
                }
            }

            if (!closed)
            {
                errors.Add(new SyllabusParseErrorDto(1, "frontmatter", "UNCLOSED_FRONTMATTER",
                    "YAML front-matter block was not closed with '---'."));
            }
        }

        var units = new List<MutableUnit>();
        var seenUnitCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        MutableUnit? currentUnit = null;
        MutableQuestion? currentQuestion = null;
        var inObjectives = false;
        var inOptions = false;

        void FlushCurrentQuestion()
        {
            if (currentUnit is not null && currentQuestion is not null)
            {
                var validated = ValidateQuestion(currentQuestion.ToRawInput(), errors);
                if (validated is not null)
                {
                    currentUnit.Questions.Add(validated);
                }
                currentQuestion = null;
            }
            inOptions = false;
        }

        for (; lineIndex < lines.Length; lineIndex++)
        {
            var lineNum = lineIndex + 1;
            var rawLine = lines[lineIndex];
            var trimmed = rawLine.Trim();

            if (string.IsNullOrWhiteSpace(trimmed))
            {
                continue;
            }

            if (trimmed.StartsWith("## ", StringComparison.Ordinal))
            {
                FlushCurrentQuestion();
                inObjectives = false;

                var unitMatch = MarkdownUnitHeaderRegex().Match(trimmed);
                if (!unitMatch.Success)
                {
                    unitMatch = MarkdownUnitDashHeaderRegex().Match(trimmed);
                }
                if (!unitMatch.Success)
                {
                    errors.Add(new SyllabusParseErrorDto(lineNum, "unit", "INVALID_UNIT_HEADER",
                        "Unit header must follow '## Unit <unitCode>: <topic>'."));
                    currentUnit = null;
                    continue;
                }

                var unitCode = unitMatch.Groups[1].Value.Trim();
                var topic = unitMatch.Groups[2].Value.Trim();

                if (!seenUnitCodes.Add(unitCode))
                {
                    errors.Add(new SyllabusParseErrorDto(lineNum, "unitCode", "DUPLICATE_UNIT_CODE",
                        $"Duplicate unitCode '{unitCode}'."));
                }

                if (string.IsNullOrWhiteSpace(topic))
                {
                    errors.Add(new SyllabusParseErrorDto(lineNum, "topic", "REQUIRED_FIELD",
                        "Unit topic cannot be empty."));
                }

                currentUnit = new MutableUnit(unitCode, topic, lineNum);
                units.Add(currentUnit);
                continue;
            }

            if (trimmed.StartsWith("### ", StringComparison.Ordinal))
            {
                FlushCurrentQuestion();
                inObjectives = false;

                if (currentUnit is null)
                {
                    errors.Add(new SyllabusParseErrorDto(lineNum, "question", "ORPHAN_QUESTION",
                        "Question block must appear inside a '## Unit' section."));
                    continue;
                }

                var qHeader = trimmed[4..].Trim();
                var qId = qHeader.StartsWith("Question ", StringComparison.OrdinalIgnoreCase)
                    ? qHeader["Question ".Length..].Trim()
                    : qHeader;

                currentQuestion = new MutableQuestion
                {
                    Line = lineNum,
                    QuestionId = string.IsNullOrWhiteSpace(qId) ? null : qId
                };
                continue;
            }

            if (trimmed.Equals("Objectives:", StringComparison.OrdinalIgnoreCase) && currentUnit is not null && currentQuestion is null)
            {
                inObjectives = true;
                inOptions = false;
                continue;
            }

            if (currentQuestion is not null)
            {
                // Indented option bullet under `- options:` (2+ spaces or tab)
                if (inOptions && IsIndentedOptionBullet(rawLine, trimmed))
                {
                    var optRaw = trimmed[1..].Trim();
                    var isCorrect = false;
                    if (optRaw.StartsWith("*", StringComparison.Ordinal))
                    {
                        isCorrect = true;
                        optRaw = optRaw[1..].Trim();
                    }

                    if (isCorrect)
                    {
                        currentQuestion.CorrectOptionIndex = currentQuestion.Options.Count;
                    }

                    currentQuestion.Options.Add(optRaw);
                    continue;
                }

                if (trimmed.StartsWith("-", StringComparison.Ordinal))
                {
                    inOptions = false;
                    var kvText = trimmed[1..].Trim();
                    var colonIdx = kvText.IndexOf(':');
                    if (colonIdx <= 0)
                    {
                        errors.Add(new SyllabusParseErrorDto(lineNum, "question", "INVALID_QUESTION_FIELD",
                            "Question property must use '- key: value' syntax."));
                        continue;
                    }

                    var key = kvText[..colonIdx].Trim();
                    var val = kvText[(colonIdx + 1)..].Trim();

                    if (key.Equals("options", StringComparison.OrdinalIgnoreCase))
                    {
                        inOptions = true;
                        if (!string.IsNullOrWhiteSpace(val))
                        {
                            foreach (var opt in val.Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                            {
                                currentQuestion.Options.Add(opt);
                            }
                        }
                    }
                    else if (key.Equals("skill", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.Skill = val;
                    }
                    else if (key.Equals("type", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.Type = val;
                    }
                    else if (key.Equals("prompt", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.Prompt = val;
                    }
                    else if (key.Equals("passage", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.Passage = val;
                    }
                    else if (key.Equals("audioScript", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.AudioScript = val;
                    }
                    else if (key.Equals("audioGroupId", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.AudioGroupId = val;
                    }
                    else if (key.Equals("explanation", StringComparison.OrdinalIgnoreCase))
                    {
                        currentQuestion.Explanation = val;
                    }
                    else if (key.Equals("acceptedAnswers", StringComparison.OrdinalIgnoreCase))
                    {
                        var sep = val.Contains('|', StringComparison.Ordinal) ? '|' : ',';
                        foreach (var ans in val.Split(sep, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                        {
                            currentQuestion.AcceptedAnswers.Add(ans);
                        }
                    }
                    else if (key.Equals("correctOptionIndex", StringComparison.OrdinalIgnoreCase))
                    {
                        if (int.TryParse(val, out var idx))
                        {
                            currentQuestion.CorrectOptionIndex = idx;
                        }
                        else
                        {
                            currentQuestion.HasInvalidCorrectOptionIndex = true;
                        }
                    }
                    else if (key.Equals("minWords", StringComparison.OrdinalIgnoreCase))
                    {
                        if (int.TryParse(val, out var mw)) currentQuestion.MinWords = mw;
                    }
                    else if (key.Equals("maxWords", StringComparison.OrdinalIgnoreCase))
                    {
                        if (int.TryParse(val, out var mxw)) currentQuestion.MaxWords = mxw;
                    }
                    else if (key.Equals("dialogueTurns", StringComparison.OrdinalIgnoreCase))
                    {
                        if (int.TryParse(val, out var dt)) currentQuestion.DialogueTurns = dt;
                    }

                    continue;
                }
            }

            if (inObjectives && currentUnit is not null && trimmed.StartsWith("-", StringComparison.Ordinal))
            {
                var objText = trimmed[1..].Trim();
                if (!string.IsNullOrWhiteSpace(objText))
                {
                    currentUnit.Objectives.Add(objText);
                }
                continue;
            }

            if (currentUnit is not null && currentQuestion is null && trimmed.StartsWith("targetQuestionCount:", StringComparison.OrdinalIgnoreCase))
            {
                var val = trimmed["targetQuestionCount:".Length..].Trim();
                if (int.TryParse(val, out var tqc) && tqc is >= 1 and <= 20)
                {
                    currentUnit.TargetQuestionCount = tqc;
                }
                else
                {
                    errors.Add(new SyllabusParseErrorDto(lineNum, "targetQuestionCount", "INVALID_TARGET_COUNT",
                        "targetQuestionCount must be between 1 and 20."));
                }
            }
        }

        FlushCurrentQuestion();

        ValidateTitle(title, 1, errors);
        var cefrLevel = ValidateCefr(cefrRaw, 1, errors);

        if (units.Count == 0)
        {
            errors.Add(new SyllabusParseErrorDto(null, "units", "EMPTY_UNITS", "At least one '## Unit' section is required."));
        }

        foreach (var unit in units)
        {
            if (unit.Questions.Count == 0 && unit.Objectives.Count == 0)
            {
                errors.Add(new SyllabusParseErrorDto(unit.Line, "unit", "EMPTY_UNIT",
                    $"Unit '{unit.UnitCode}' must contain at least one question or objective."));
            }
        }

        if (errors.Count > 0)
        {
            return new ParseSyllabusResponse(false, null, errors);
        }

        var unitDtos = units.Select(u => new SyllabusUnitDto(
            u.UnitCode,
            u.Topic,
            u.Objectives,
            u.TargetQuestionCount,
            u.Questions)).ToList();

        var mode = DetermineMode(unitDtos);
        var duration = recommendedDuration ?? EstimateBlueprintDuration(cefrLevel, unitDtos);
        return new ParseSyllabusResponse(true, new SyllabusBlueprintDto(title, cefrLevel, duration, mode, unitDtos), errors);
    }

    private static ParseSyllabusResponse ParseCsv(string content)
    {
        var errors = new List<SyllabusParseErrorDto>();
        var records = ParseCsvRecords(content, errors);
        if (records.Count == 0)
        {
            errors.Add(new SyllabusParseErrorDto(1, "content", "EMPTY_CSV", "CSV content must contain a header row and at least one data row."));
            return new ParseSyllabusResponse(false, null, errors);
        }

        var headerRecord = records[0];
        var columnMap = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < headerRecord.Fields.Count; i++)
        {
            var colName = headerRecord.Fields[i].Trim();
            if (!string.IsNullOrEmpty(colName) && !columnMap.ContainsKey(colName))
            {
                columnMap[colName] = i;
            }
        }

        string[] requiredHeaders = ["title", "cefrLevel", "unitCode", "topic", "skill", "type", "prompt"];
        foreach (var req in requiredHeaders)
        {
            if (!columnMap.ContainsKey(req))
            {
                errors.Add(new SyllabusParseErrorDto(headerRecord.Line, req, "MISSING_HEADER",
                    $"Required CSV column '{req}' is missing from the header row."));
            }
        }

        if (records.Count < 2)
        {
            errors.Add(new SyllabusParseErrorDto(1, "rows", "NO_DATA_ROWS", "CSV must contain at least one data row."));
            return new ParseSyllabusResponse(false, null, errors);
        }

        if (errors.Count > 0)
        {
            return new ParseSyllabusResponse(false, null, errors);
        }

        string GetCol(IReadOnlyList<string> row, string name) =>
            columnMap.TryGetValue(name, out var idx) && idx < row.Count ? row[idx].Trim() : string.Empty;

        string? syllabusTitle = null;
        CefrLevel? syllabusCefr = null;
        int? syllabusDuration = null;

        var unitList = new List<MutableUnit>();
        var unitLookup = new Dictionary<string, MutableUnit>(StringComparer.OrdinalIgnoreCase);

        for (var r = 1; r < records.Count; r++)
        {
            var rec = records[r];
            if (rec.Fields.All(string.IsNullOrWhiteSpace))
            {
                continue;
            }

            var rowTitle = GetCol(rec.Fields, "title");
            if (syllabusTitle is null)
            {
                syllabusTitle = rowTitle;
                ValidateTitle(syllabusTitle, rec.Line, errors);
            }

            var rowCefrRaw = GetCol(rec.Fields, "cefrLevel");
            if (syllabusCefr is null)
            {
                syllabusCefr = ValidateCefr(rowCefrRaw, rec.Line, errors);
            }
            else if (!string.IsNullOrWhiteSpace(rowCefrRaw) && !Enum.TryParse<CefrLevel>(rowCefrRaw, true, out _))
            {
                errors.Add(new SyllabusParseErrorDto(rec.Line, "cefrLevel", "INVALID_CEFR",
                    $"Invalid cefrLevel '{rowCefrRaw}'. Expected A1, A2, B1, B2, or C1."));
            }

            var durRaw = GetCol(rec.Fields, "recommendedDurationMinutes");
            if (!string.IsNullOrWhiteSpace(durRaw))
            {
                if (int.TryParse(durRaw, out var durVal) && durVal is >= 5 and <= 240)
                {
                    syllabusDuration ??= durVal;
                }
                else
                {
                    errors.Add(new SyllabusParseErrorDto(rec.Line, "recommendedDurationMinutes", "DURATION_OUT_OF_RANGE",
                        "recommendedDurationMinutes must be an integer between 5 and 240."));
                }
            }

            var unitCode = GetCol(rec.Fields, "unitCode");
            var topic = GetCol(rec.Fields, "topic");
            if (string.IsNullOrWhiteSpace(unitCode))
            {
                errors.Add(new SyllabusParseErrorDto(rec.Line, "unitCode", "REQUIRED_FIELD", "unitCode is required."));
            }
            if (string.IsNullOrWhiteSpace(topic))
            {
                errors.Add(new SyllabusParseErrorDto(rec.Line, "topic", "REQUIRED_FIELD", "topic is required."));
            }

            var objectivesRaw = GetCol(rec.Fields, "objectives");
            var objectives = string.IsNullOrWhiteSpace(objectivesRaw)
                ? Array.Empty<string>()
                : objectivesRaw.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

            MutableUnit? unit = null;
            if (!string.IsNullOrWhiteSpace(unitCode))
            {
                if (!unitLookup.TryGetValue(unitCode, out unit))
                {
                    unit = new MutableUnit(unitCode, topic, rec.Line);
                    unitLookup[unitCode] = unit;
                    unitList.Add(unit);
                }

                foreach (var obj in objectives)
                {
                    if (!unit.Objectives.Contains(obj, StringComparer.OrdinalIgnoreCase))
                    {
                        unit.Objectives.Add(obj);
                    }
                }
            }

            var questionId = GetCol(rec.Fields, "questionId");
            var skill = GetCol(rec.Fields, "skill");
            var type = GetCol(rec.Fields, "type");
            var prompt = GetCol(rec.Fields, "prompt");
            var optionsRaw = GetCol(rec.Fields, "options");
            var correctIdxRaw = GetCol(rec.Fields, "correctOptionIndex");
            var acceptedRaw = GetCol(rec.Fields, "acceptedAnswers");
            var minWordsRaw = GetCol(rec.Fields, "minWords");
            var explanation = GetCol(rec.Fields, "explanation");
            var passage = GetCol(rec.Fields, "passage");
            var audioScript = GetCol(rec.Fields, "audioScript");
            var audioGroupId = GetCol(rec.Fields, "audioGroupId");

            var isOutlineOnlyRow = string.IsNullOrWhiteSpace(skill) &&
                                   string.IsNullOrWhiteSpace(type) &&
                                   string.IsNullOrWhiteSpace(prompt) &&
                                   objectives.Length > 0;

            if (isOutlineOnlyRow)
            {
                continue;
            }

            int? correctOptionIndex = null;
            var hasInvalidCorrectIdx = false;
            if (!string.IsNullOrWhiteSpace(correctIdxRaw))
            {
                if (int.TryParse(correctIdxRaw, out var parsedIdx))
                {
                    correctOptionIndex = parsedIdx;
                }
                else
                {
                    hasInvalidCorrectIdx = true;
                }
            }

            int? minWords = null;
            if (!string.IsNullOrWhiteSpace(minWordsRaw) && int.TryParse(minWordsRaw, out var parsedMinWords))
            {
                minWords = parsedMinWords;
            }

            var options = string.IsNullOrWhiteSpace(optionsRaw)
                ? Array.Empty<string>()
                : optionsRaw.Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            var acceptedAnswers = string.IsNullOrWhiteSpace(acceptedRaw)
                ? Array.Empty<string>()
                : acceptedRaw.Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

            var rawQ = new RawQuestionInput
            {
                Line = rec.Line,
                FieldPrefix = string.Empty,
                QuestionId = string.IsNullOrWhiteSpace(questionId) ? null : questionId,
                Skill = skill,
                Type = type,
                Prompt = prompt,
                Passage = string.IsNullOrWhiteSpace(passage) ? null : passage,
                AudioScript = string.IsNullOrWhiteSpace(audioScript) ? null : audioScript,
                AudioGroupId = string.IsNullOrWhiteSpace(audioGroupId) ? null : audioGroupId,
                Options = options,
                CorrectOptionIndex = correctOptionIndex,
                HasInvalidCorrectOptionIndex = hasInvalidCorrectIdx,
                AcceptedAnswers = acceptedAnswers,
                MinWords = minWords,
                Explanation = string.IsNullOrWhiteSpace(explanation) ? null : explanation
            };

            var validatedQ = ValidateQuestion(rawQ, errors);
            if (validatedQ is not null && unit is not null)
            {
                unit.Questions.Add(validatedQ);
            }
        }

        if (unitList.Count == 0)
        {
            errors.Add(new SyllabusParseErrorDto(null, "units", "EMPTY_UNITS", "At least one unit is required."));
        }

        if (errors.Count > 0)
        {
            return new ParseSyllabusResponse(false, null, errors);
        }

        var unitDtos = unitList.Select(u => new SyllabusUnitDto(
            u.UnitCode,
            u.Topic,
            u.Objectives,
            u.TargetQuestionCount,
            u.Questions)).ToList();

        var effectiveCefr = syllabusCefr ?? CefrLevel.A2;
        var mode = DetermineMode(unitDtos);
        var duration = syllabusDuration ?? EstimateBlueprintDuration(effectiveCefr, unitDtos);
        return new ParseSyllabusResponse(
            true,
            new SyllabusBlueprintDto(syllabusTitle ?? "Untitled Syllabus", effectiveCefr, duration, mode, unitDtos),
            errors);
    }

    private static SyllabusQuestionDto? ValidateQuestion(RawQuestionInput raw, List<SyllabusParseErrorDto> errors)
    {
        var initialErrorCount = errors.Count;

        Skill? parsedSkill = null;
        if (string.IsNullOrWhiteSpace(raw.Skill))
        {
            errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}skill", "REQUIRED_FIELD", "skill is required."));
        }
        else if (Enum.TryParse<Skill>(raw.Skill.Trim(), ignoreCase: true, out var s) && Enum.IsDefined(s))
        {
            parsedSkill = s;
        }
        else
        {
            errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}skill", "INVALID_SKILL",
                $"Invalid skill '{raw.Skill}'. Must be listening, reading, writing, or speaking."));
        }

        var normalizedType = raw.Type?.Trim().ToLowerInvariant() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(normalizedType))
        {
            errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}type", "REQUIRED_FIELD", "type is required."));
        }
        else if (!AllowedQuestionTypes.Contains(normalizedType))
        {
            errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}type", "INVALID_QUESTION_TYPE",
                $"Unsupported question type '{raw.Type}'."));
        }

        if (string.IsNullOrWhiteSpace(raw.Prompt))
        {
            errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}prompt", "REQUIRED_FIELD", "prompt is required."));
        }

        if (raw.HasInvalidCorrectOptionIndex)
        {
            errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}correctOptionIndex", "INVALID_INDEX",
                "correctOptionIndex must be an integer."));
        }

        if (McqOptionTypes.Contains(normalizedType))
        {
            if (raw.Options.Count is < 2 or > 6)
            {
                errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}options", "INVALID_OPTIONS_COUNT",
                    $"Question type '{normalizedType}' requires between 2 and 6 options."));
            }
            else if (!raw.CorrectOptionIndex.HasValue)
            {
                errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}correctOptionIndex", "REQUIRED_FIELD",
                    $"Question type '{normalizedType}' requires correctOptionIndex."));
            }
            else if (raw.CorrectOptionIndex.Value < 0 || raw.CorrectOptionIndex.Value >= raw.Options.Count)
            {
                errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}correctOptionIndex", "INDEX_OUT_OF_RANGE",
                    $"correctOptionIndex {raw.CorrectOptionIndex.Value} is out of bounds for {raw.Options.Count} options."));
            }
        }
        else if (ClozeGapTypes.Contains(normalizedType))
        {
            if (raw.AcceptedAnswers.Count == 0)
            {
                errors.Add(new SyllabusParseErrorDto(raw.Line, $"{raw.FieldPrefix}acceptedAnswers", "REQUIRED_FIELD",
                    $"Question type '{normalizedType}' requires at least one acceptedAnswer."));
            }
        }

        if (errors.Count > initialErrorCount || !parsedSkill.HasValue)
        {
            return null;
        }

        return new SyllabusQuestionDto(
            QuestionId: raw.QuestionId,
            Skill: parsedSkill.Value,
            Type: normalizedType,
            Prompt: raw.Prompt!.Trim(),
            Passage: raw.Passage,
            AudioScript: raw.AudioScript,
            AudioGroupId: raw.AudioGroupId,
            Options: raw.Options,
            CorrectOptionIndex: raw.CorrectOptionIndex,
            AcceptedAnswers: raw.AcceptedAnswers,
            MinWords: raw.MinWords,
            MaxWords: raw.MaxWords,
            DialogueTurns: raw.DialogueTurns,
            Explanation: raw.Explanation);
    }

    private static void ValidateTitle(string title, int? line, List<SyllabusParseErrorDto> errors)
    {
        if (string.IsNullOrWhiteSpace(title))
        {
            errors.Add(new SyllabusParseErrorDto(line, "title", "REQUIRED_FIELD", "title is required."));
        }
        else if (title.Length is < 3 or > 150)
        {
            errors.Add(new SyllabusParseErrorDto(line, "title", "TITLE_LENGTH",
                "title must be between 3 and 150 characters."));
        }
    }

    private static CefrLevel ValidateCefr(string? cefrRaw, int? line, List<SyllabusParseErrorDto> errors)
    {
        if (string.IsNullOrWhiteSpace(cefrRaw))
        {
            errors.Add(new SyllabusParseErrorDto(line, "cefrLevel", "REQUIRED_FIELD", "cefrLevel is required."));
            return CefrLevel.A2;
        }

        if (Enum.TryParse<CefrLevel>(cefrRaw.Trim(), ignoreCase: true, out var parsed) && Enum.IsDefined(parsed))
        {
            return parsed;
        }

        errors.Add(new SyllabusParseErrorDto(line, "cefrLevel", "INVALID_CEFR",
            $"Invalid cefrLevel '{cefrRaw}'. Expected A1, A2, B1, B2, or C1."));
        return CefrLevel.A2;
    }

    private static string DetermineMode(IReadOnlyList<SyllabusUnitDto> units)
    {
        var withQuestions = units.Count(u => u.Questions.Count > 0);
        if (withQuestions == units.Count)
        {
            return "question_bank";
        }

        if (withQuestions == 0)
        {
            return "outline_only";
        }

        return "hybrid";
    }

    private static int EstimateBlueprintDuration(CefrLevel cefr, IReadOnlyList<SyllabusUnitDto> units)
    {
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var activeSkills = new HashSet<Skill>();

        foreach (var unit in units)
        {
            if (unit.Questions.Count > 0)
            {
                foreach (var q in unit.Questions)
                {
                    activeSkills.Add(q.Skill);
                    var key = q.Skill.ToString();
                    counts[key] = counts.TryGetValue(key, out var c) ? c + 1 : 1;
                }
            }
            else
            {
                activeSkills.Add(Skill.Reading);
                var key = Skill.Reading.ToString();
                var target = unit.TargetQuestionCount ?? 2;
                counts[key] = counts.TryGetValue(key, out var c) ? c + target : target;
            }
        }

        if (activeSkills.Count == 0)
        {
            activeSkills.Add(Skill.Reading);
        }

        return SuggestedDurationCalculator.Calculate(cefr, activeSkills, counts).SuggestedMinutes;
    }

    private static List<CsvRecord> ParseCsvRecords(string content, List<SyllabusParseErrorDto> errors)
    {
        var records = new List<CsvRecord>();
        var currentFields = new List<string>();
        var currentField = new StringBuilder();
        var inQuotes = false;
        var currentLine = 1;
        var recordStartLine = 1;

        for (var i = 0; i < content.Length; i++)
        {
            var ch = content[i];

            if (inQuotes)
            {
                if (ch == '"')
                {
                    if (i + 1 < content.Length && content[i + 1] == '"')
                    {
                        currentField.Append('"');
                        i++;
                    }
                    else
                    {
                        inQuotes = false;
                    }
                }
                else
                {
                    if (ch == '\n')
                    {
                        currentLine++;
                    }
                    currentField.Append(ch);
                }
            }
            else
            {
                if (ch == '"' && currentField.Length == 0)
                {
                    inQuotes = true;
                }
                else if (ch == ',')
                {
                    currentFields.Add(currentField.ToString());
                    currentField.Clear();
                }
                else if (ch == '\r' || ch == '\n')
                {
                    if (ch == '\r' && i + 1 < content.Length && content[i + 1] == '\n')
                    {
                        i++;
                    }

                    currentFields.Add(currentField.ToString());
                    currentField.Clear();

                    if (currentFields.Any(f => !string.IsNullOrWhiteSpace(f)))
                    {
                        records.Add(new CsvRecord(recordStartLine, currentFields));
                    }

                    currentFields = new List<string>();
                    currentLine++;
                    recordStartLine = currentLine;
                }
                else
                {
                    currentField.Append(ch);
                }
            }
        }

        if (inQuotes)
        {
            errors.Add(new SyllabusParseErrorDto(recordStartLine, "csv", "UNTERMINATED_QUOTE",
                "Unterminated quoted field in CSV content."));
        }

        if (currentField.Length > 0 || currentFields.Count > 0)
        {
            currentFields.Add(currentField.ToString());
            if (currentFields.Any(f => !string.IsNullOrWhiteSpace(f)))
            {
                records.Add(new CsvRecord(recordStartLine, currentFields));
            }
        }

        return records;
    }

    private static bool IsIndentedOptionBullet(string rawLine, string trimmed)
    {
        if (!trimmed.StartsWith("-", StringComparison.Ordinal))
        {
            return false;
        }

        if (rawLine.StartsWith('\t'))
        {
            return true;
        }

        var leadingSpaces = 0;
        while (leadingSpaces < rawLine.Length && rawLine[leadingSpaces] == ' ')
        {
            leadingSpaces++;
        }

        return leadingSpaces >= 2 || (leadingSpaces > 0 && leadingSpaces < rawLine.Length && rawLine[leadingSpaces] == '\t');
    }

    private static string? GetOptionalString(JsonElement obj, string name)
    {
        if (!obj.TryGetProperty(name, out var prop) || prop.ValueKind == JsonValueKind.Null)
        {
            return null;
        }

        return prop.ValueKind == JsonValueKind.String ? prop.GetString() : prop.ToString();
    }

    private static int? GetOptionalInt(JsonElement obj, string name, out bool invalid)
    {
        invalid = false;
        if (!obj.TryGetProperty(name, out var prop) || prop.ValueKind == JsonValueKind.Null)
        {
            return null;
        }

        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt32(out var val))
        {
            return val;
        }

        invalid = true;
        return null;
    }

    private static IReadOnlyList<string> GetStringArray(JsonElement obj, string name)
    {
        if (!obj.TryGetProperty(name, out var prop) || prop.ValueKind != JsonValueKind.Array)
        {
            return Array.Empty<string>();
        }

        var list = new List<string>();
        foreach (var item in prop.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String)
            {
                var str = item.GetString();
                if (!string.IsNullOrWhiteSpace(str))
                {
                    list.Add(str.Trim());
                }
            }
        }

        return list;
    }

    [GeneratedRegex(@"^##\s+Unit\s+([^:\r\n]+?)\s*:\s*(.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex MarkdownUnitHeaderRegex();

    [GeneratedRegex(@"^##\s+Unit\s+([^\s:\r\n]+)\s+-\s+(.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex MarkdownUnitDashHeaderRegex();

    private sealed record CsvRecord(int Line, IReadOnlyList<string> Fields);

    private sealed class MutableUnit
    {
        public MutableUnit(string unitCode, string topic, int line)
        {
            UnitCode = unitCode;
            Topic = topic;
            Line = line;
        }

        public string UnitCode { get; }
        public string Topic { get; }
        public int Line { get; }
        public List<string> Objectives { get; } = new();
        public int? TargetQuestionCount { get; set; }
        public List<SyllabusQuestionDto> Questions { get; } = new();
    }

    private sealed class MutableQuestion
    {
        public int Line { get; set; }
        public string? QuestionId { get; set; }
        public string? Skill { get; set; }
        public string? Type { get; set; }
        public string? Prompt { get; set; }
        public string? Passage { get; set; }
        public string? AudioScript { get; set; }
        public string? AudioGroupId { get; set; }
        public List<string> Options { get; } = new();
        public int? CorrectOptionIndex { get; set; }
        public bool HasInvalidCorrectOptionIndex { get; set; }
        public List<string> AcceptedAnswers { get; } = new();
        public int? MinWords { get; set; }
        public int? MaxWords { get; set; }
        public int? DialogueTurns { get; set; }
        public string? Explanation { get; set; }

        public RawQuestionInput ToRawInput() => new()
        {
            Line = Line,
            FieldPrefix = string.Empty,
            QuestionId = QuestionId,
            Skill = Skill,
            Type = Type,
            Prompt = Prompt,
            Passage = Passage,
            AudioScript = AudioScript,
            AudioGroupId = AudioGroupId,
            Options = Options,
            CorrectOptionIndex = CorrectOptionIndex,
            HasInvalidCorrectOptionIndex = HasInvalidCorrectOptionIndex,
            AcceptedAnswers = AcceptedAnswers,
            MinWords = MinWords,
            MaxWords = MaxWords,
            DialogueTurns = DialogueTurns,
            Explanation = Explanation
        };
    }

    private sealed class RawQuestionInput
    {
        public int? Line { get; set; }
        public string FieldPrefix { get; set; } = string.Empty;
        public string? QuestionId { get; set; }
        public string? Skill { get; set; }
        public string? Type { get; set; }
        public string? Prompt { get; set; }
        public string? Passage { get; set; }
        public string? AudioScript { get; set; }
        public string? AudioGroupId { get; set; }
        public IReadOnlyList<string> Options { get; set; } = Array.Empty<string>();
        public int? CorrectOptionIndex { get; set; }
        public bool HasInvalidCorrectOptionIndex { get; set; }
        public IReadOnlyList<string> AcceptedAnswers { get; set; } = Array.Empty<string>();
        public int? MinWords { get; set; }
        public int? MaxWords { get; set; }
        public int? DialogueTurns { get; set; }
        public string? Explanation { get; set; }
    }
}
