using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;
using EnglishAi.IntegrationTests.Fixtures;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Integration;

[Collection("BackendIntegration")]
public sealed class SyllabusEngineTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IntegrationTestWebAppFactory _factory;

    public SyllabusEngineTests(IntegrationTestWebAppFactory factory)
    {
        _factory = factory;
    }

    private async Task<HttpClient> CreateClientAsync(bool configureAi = true)
    {
        var client = _factory.CreateClient();
        var guestRes = await client.PostAsJsonAsync("/api/auth/guest", new { displayName = "Syllabus Tester", targetCefr = "A2" });
        guestRes.EnsureSuccessStatusCode();
        var auth = await guestRes.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.Token);

        if (configureAi)
        {
            var putRes = await client.PutAsJsonAsync("/api/ai-config", new
            {
                name = "Mock AI",
                providerMode = "OpenAiCompatible",
                baseUrl = _factory.MockAi.BaseUrl,
                apiKey = "sk-test-syl",
                chatModel = "gpt-4o-mini",
                sttModel = "whisper-1",
                ttsModel = "tts-1",
                timeoutSeconds = 30,
                isActive = true
            });
            putRes.StatusCode.Should().Be(HttpStatusCode.OK);
        }

        return client;
    }

    [Fact]
    public async Task GetTemplates_ReturnsAll6PreSeededSampleTemplatesWithRawContent()
    {
        using var client = await CreateClientAsync(configureAi: false);

        var res = await client.GetAsync("/api/syllabus-templates");
        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var payload = await res.Content.ReadFromJsonAsync<SyllabusTemplateListResponse>(JsonOptions);

        payload!.SampleTemplates.Should().HaveCount(6);
        payload.SampleTemplates.Should().OnlyContain(t =>
            t.IsSampleTemplate &&
            t.SuggestedDurationMinutes >= 5 &&
            !string.IsNullOrWhiteSpace(t.RawSampleContent));
        payload.SampleTemplates.Select(t => t.SourceFormat).Should().Contain([
            SyllabusFormat.Json,
            SyllabusFormat.Markdown,
            SyllabusFormat.Csv
        ]);
    }

    [Fact]
    public async Task ParseSyllabus_ValidAndInvalidPayloads_ReturnExpectedStructuredResults()
    {
        using var client = await CreateClientAsync(configureAi: false);

        // Valid parse from all 6 sample templates
        var templatesRes = await client.GetFromJsonAsync<SyllabusTemplateListResponse>("/api/syllabus-templates", JsonOptions);
        foreach (var tpl in templatesRes!.SampleTemplates)
        {
            var parseRes = await client.PostAsJsonAsync("/api/syllabus-templates/parse", new
            {
                format = tpl.SourceFormat.ToString(),
                content = tpl.RawSampleContent
            });
            parseRes.StatusCode.Should().Be(HttpStatusCode.OK);
            var parsed = await parseRes.Content.ReadFromJsonAsync<ParseSyllabusResponse>(JsonOptions);
            parsed!.Valid.Should().BeTrue($"Sample template '{tpl.Title}' should parse cleanly");
            parsed.Blueprint.Should().NotBeNull();
        }

        // Missing-fields CSV -> >= 3 row-level errors
        const string missingFieldsCsv = """
            title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
            Invalid Field Boundary Syllabus,A2,30,U01,Empty Prompt,Obj,MF-01,reading,mcq,,"Option A|Option B|Option C",0,,,"Prompt cannot be empty."
            Invalid Field Boundary Syllabus,A2,30,U02,Unknown Skill,Obj,MF-02,invalid_skill,mcq,"Choose one.","First|Second|Third",1,,,"Skill must be valid."
            Invalid Field Boundary Syllabus,A2,30,U03,Out Of Range,Obj,MF-03,reading,mcq,"Select valid.","He go.|He goes.|He going.",5,,,"Index 5 out of bounds."
            """;

        var badCsvRes = await client.PostAsJsonAsync("/api/syllabus-templates/parse", new
        {
            format = "Csv",
            content = missingFieldsCsv
        });
        badCsvRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var badCsv = await badCsvRes.Content.ReadFromJsonAsync<ParseSyllabusResponse>(JsonOptions);
        badCsv!.Valid.Should().BeFalse();
        badCsv.Errors.Count.Should().BeGreaterThanOrEqualTo(3);

        // Invalid format enum -> 400 ProblemDetails
        var badFmtRes = await client.PostAsJsonAsync("/api/syllabus-templates/parse", new
        {
            format = "Xml",
            content = "<syllabus />"
        });
        badFmtRes.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        badFmtRes.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task GenerateExam_FromTemplatesAndInlineWithShufflingAndOutlineSynthesis_WorksEndToEnd()
    {
        using var client = await CreateClientAsync(configureAi: true);

        var templatesRes = await client.GetFromJsonAsync<SyllabusTemplateListResponse>("/api/syllabus-templates", JsonOptions);
        var ketJsonTemplate = templatesRes!.SampleTemplates.First(t => t.SourceFormat == SyllabusFormat.Json && t.Title.Contains("KET"));
        var outlineMdTemplate = templatesRes.SampleTemplates.First(t => t.SourceFormat == SyllabusFormat.Markdown && t.Title.Contains("Outline"));

        // 1. Validation edge cases
        var missingBoth = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            shuffleQuestions = true,
            shuffleOptions = true
        });
        missingBoth.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var malformedId = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = "not-a-valid-uuid",
            shuffleQuestions = true,
            shuffleOptions = true
        });
        malformedId.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var unknownId = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = Guid.NewGuid().ToString(),
            shuffleQuestions = true,
            shuffleOptions = true
        });
        unknownId.StatusCode.Should().Be(HttpStatusCode.NotFound);

        var badDur = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = ketJsonTemplate.Id.ToString(),
            shuffleQuestions = true,
            shuffleOptions = true,
            configuredDurationMinutes = 241
        });
        badDur.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // 2. Deterministic non-shuffled generation from KET JSON template
        var det1Res = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = ketJsonTemplate.Id.ToString(),
            shuffleQuestions = false,
            shuffleOptions = false
        });
        det1Res.StatusCode.Should().Be(HttpStatusCode.Created);
        var det1 = await det1Res.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);

        var det2Res = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = ketJsonTemplate.Id.ToString(),
            shuffleQuestions = false,
            shuffleOptions = false
        });
        det2Res.StatusCode.Should().Be(HttpStatusCode.Created);
        var det2 = await det2Res.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);

        det1!.Mode.Should().Be(ExamMode.SyllabusExam);
        det1.Questions.Select(q => q.Prompt).Should().Equal(det2!.Questions.Select(q => q.Prompt));

        // Verify canonical section ordering Listening -> Reading -> Writing -> Speaking even when shuffleQuestions == false
        var detOrderIndexes = det1.Questions.Select(q => q.Skill switch
        {
            Skill.Listening => 0,
            Skill.Reading => 1,
            Skill.Writing => 2,
            Skill.Speaking => 3,
            _ => 9
        }).ToList();
        detOrderIndexes.Should().BeInAscendingOrder();

        // Listening question has TTS audioUrl playable & maxPlays = 2
        var listeningQ = det1.Questions.First(q => q.Skill == Skill.Listening);
        listeningQ.MaxPlays.Should().Be(2);
        listeningQ.AudioUrl.Should().NotBeNullOrWhiteSpace();
        var audioRes = await client.GetAsync(listeningQ.AudioUrl);
        audioRes.StatusCode.Should().Be(HttpStatusCode.OK);

        // 3. Outline-only synthesis from Markdown template -> >= 3 questions synthesized via MockAI
        var outlineRes = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = outlineMdTemplate.Id.ToString(),
            shuffleQuestions = true,
            shuffleOptions = true,
            configuredDurationMinutes = 25
        });
        outlineRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var outlineExam = await outlineRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        outlineExam!.Questions.Count.Should().BeGreaterThanOrEqualTo(3);
        outlineExam.ConfiguredDurationMinutes.Should().Be(25);

        // 4. Start & submit generated syllabus exam
        (await client.PostAsync($"/api/exams/{det1.ExamId}/start", null)).EnsureSuccessStatusCode();
        var readingMcq = det1.Questions.First(q => q.Skill == Skill.Reading && q.QuestionType == "Mcq");
        var submitRes = await client.PostAsJsonAsync($"/api/exams/{det1.ExamId}/submit", new
        {
            submissionReason = "Manual",
            answers = new[]
            {
                new { examQuestionId = readingMcq.Id, answerText = readingMcq.Options[0] }
            }
        });
        submitRes.StatusCode.Should().Be(HttpStatusCode.OK);
        var submitted = await submitRes.Content.ReadFromJsonAsync<ExamSubmitResponse>(JsonOptions);
        submitted!.Status.Should().Be(ExamStatus.Submitted);
        submitted.PerQuestionFeedback.Should().HaveCount(det1.Questions.Count);
    }

    [Fact]
    public async Task GenerateExam_OutlineOnlyWithUnreachableAi_Returns502ProblemDetails()
    {
        using var client = await CreateClientAsync(configureAi: true);

        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var failingPort = ((IPEndPoint)listener.LocalEndpoint).Port;
        var serverTask = Task.Run(async () =>
        {
            using var tcp = await listener.AcceptTcpClientAsync();
            await using var stream = tcp.GetStream();
            var buf = new byte[4096];
            _ = await stream.ReadAsync(buf);
            const string responseText =
                "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(responseText));
            await stream.FlushAsync();
        });

        await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Failing AI",
            providerMode = "OpenAiCompatible",
            baseUrl = $"http://127.0.0.1:{failingPort}/v1",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 10,
            isActive = true
        });

        const string outlineMd = """
            ---
            title: B2 Outline Fail Test
            cefrLevel: B2
            ---

            ## Unit U01: Remote Work
            Objectives:
            - Discuss remote collaboration
            """;

        var res = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            format = "Markdown",
            content = outlineMd,
            shuffleQuestions = true,
            shuffleOptions = true
        });
        await serverTask;
        res.StatusCode.Should().Be(HttpStatusCode.BadGateway);
        res.Content.Headers.ContentType?.MediaType.Should().Be("application/problem+json");
    }

    [Fact]
    public async Task GenerateExam_BuiltInMockModeHybridAndShuffledSectionOrder_WorkCleanly()
    {
        using var client = await CreateClientAsync(configureAi: false);

        // Configure ProviderMode.Mock (exercises MockAiGateway.cs syllabus_outline handler)
        var putRes = await client.PutAsJsonAsync("/api/ai-config", new
        {
            name = "Built-in Mock",
            providerMode = "Mock",
            baseUrl = "mock://local",
            chatModel = "gpt-4o-mini",
            sttModel = "whisper-1",
            ttsModel = "tts-1",
            timeoutSeconds = 30,
            isActive = true
        });
        putRes.StatusCode.Should().Be(HttpStatusCode.OK);

        var templatesRes = await client.GetFromJsonAsync<SyllabusTemplateListResponse>("/api/syllabus-templates", JsonOptions);
        var hybridJson = templatesRes!.SampleTemplates.First(t => t.SourceFormat == SyllabusFormat.Json && t.Title.Contains("Hybrid"));
        var ketJson = templatesRes.SampleTemplates.First(t => t.SourceFormat == SyllabusFormat.Json && t.Title.Contains("KET"));

        // Hybrid JSON (1 explicit + 3 synthesized = 4 questions)
        var hybridRes = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = hybridJson.Id.ToString(),
            shuffleQuestions = true,
            shuffleOptions = true
        });
        hybridRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var hybridExam = await hybridRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        hybridExam!.Questions.Count.Should().BeGreaterThanOrEqualTo(4);

        // Shuffled KET JSON preserves canonical section order Listening -> Reading -> Writing -> Speaking
        var shuffledKetRes = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            templateId = ketJson.Id.ToString(),
            shuffleQuestions = true,
            shuffleOptions = true
        });
        shuffledKetRes.StatusCode.Should().Be(HttpStatusCode.Created);
        var shuffledKet = await shuffledKetRes.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);
        var orderIndexes = shuffledKet!.Questions.Select(q => q.Skill switch
        {
            Skill.Listening => 0,
            Skill.Reading => 1,
            Skill.Writing => 2,
            Skill.Speaking => 3,
            _ => 9
        }).ToList();
        orderIndexes.Should().BeInAscendingOrder();
    }

    [Fact]
    public async Task GenerateExam_UnshuffledInlineKetSampleWithMixedUnitSkillOrder_EnforcesCanonicalSectionOrder()
    {
        using var client = await CreateClientAsync(configureAi: true);

        // Mirrors ket-sample.json where U01 has Reading, Reading, Listening and U02 has Listening, Writing, Speaking
        const string ketSampleJson = """
            {
              "title": "Cambridge A2 Key & StartUp 2 Midterm",
              "cefrLevel": "A2",
              "recommendedDurationMinutes": 45,
              "units": [
                {
                  "unitCode": "U01",
                  "topic": "Jobs and Daily Routines",
                  "objectives": ["Present simple routines"],
                  "questions": [
                    {
                      "questionId": "KET-R1-01",
                      "skill": "reading",
                      "type": "mcq",
                      "prompt": "Where does a receptionist usually work?",
                      "options": ["At a hotel front desk", "In an airplane cockpit", "On a farm tractor"],
                      "correctOptionIndex": 0,
                      "explanation": "A receptionist greets visitors at a front desk."
                    },
                    {
                      "questionId": "KET-R5-01",
                      "skill": "reading",
                      "type": "open_cloze",
                      "prompt": "She ___ to work by bus every morning.",
                      "acceptedAnswers": ["goes", "travels"],
                      "explanation": "Third-person singular present simple."
                    },
                    {
                      "questionId": "KET-L1-01",
                      "skill": "listening",
                      "type": "mcq",
                      "audioScript": "Manager: Daily briefing starts at quarter past nine.",
                      "prompt": "What time does the morning office meeting start?",
                      "options": ["At quarter past nine", "At half past eleven", "At five in the afternoon"],
                      "correctOptionIndex": 0,
                      "explanation": "Starts at 9:15 a.m."
                    }
                  ]
                },
                {
                  "unitCode": "U02",
                  "topic": "Travel and Directions",
                  "objectives": ["Directions"],
                  "questions": [
                    {
                      "questionId": "KET-L2-01",
                      "skill": "listening",
                      "type": "mcq",
                      "audioScript": "Station Announcer: Cambridge train boards at Platform 6.",
                      "prompt": "Which platform does the train to Cambridge leave from?",
                      "options": ["Platform 2", "Platform 6", "Platform 9"],
                      "correctOptionIndex": 1,
                      "explanation": "Platform 6."
                    },
                    {
                      "questionId": "KET-W6-01",
                      "skill": "writing",
                      "type": "guided_email",
                      "prompt": "Write an email (25-35 words) explaining how to get to your workplace.",
                      "minWords": 25
                    },
                    {
                      "questionId": "KET-S1-01",
                      "skill": "speaking",
                      "type": "dialogue_qa",
                      "prompt": "Describe how you usually travel to work.",
                      "dialogueTurns": 4
                    }
                  ]
                }
              ]
            }
            """;

        var res = await client.PostAsJsonAsync("/api/syllabus-templates/generate-exam", new
        {
            format = "Json",
            content = ketSampleJson,
            shuffleQuestions = false,
            shuffleOptions = false
        });
        res.StatusCode.Should().Be(HttpStatusCode.Created);
        var exam = await res.Content.ReadFromJsonAsync<ExamDetailResponse>(JsonOptions);

        exam!.Questions.Select(q => q.Skill).Should().Equal(
            Skill.Listening,
            Skill.Listening,
            Skill.Reading,
            Skill.Reading,
            Skill.Writing,
            Skill.Speaking);

        // Deterministic within-section ordering preserved
        exam.Questions[0].Prompt.Should().Contain("morning office meeting");
        exam.Questions[1].Prompt.Should().Contain("train to Cambridge");
        exam.Questions[2].Prompt.Should().Contain("receptionist");
        exam.Questions[3].Prompt.Should().Contain("by bus every morning");
    }
}
