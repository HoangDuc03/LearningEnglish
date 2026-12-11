using EnglishAi.Application.Services;
using EnglishAi.Domain.Enums;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class SyllabusParserTests
{
    [Fact]
    public void Parse_ValidJsonMarkdownAndCsvBlueprints_DetectModesCorrectly()
    {
        const string jsonBank = """
            {
              "title": "Cambridge A2 Key (KET) Sample Mock",
              "cefrLevel": "A2",
              "recommendedDurationMinutes": 45,
              "units": [
                {
                  "unitCode": "U01",
                  "topic": "Jobs",
                  "objectives": ["Present simple"],
                  "questions": [
                    {
                      "questionId": "Q1",
                      "skill": "reading",
                      "type": "mcq",
                      "prompt": "Where does a nurse work?",
                      "options": ["At a hospital", "In a bakery", "On a boat"],
                      "correctOptionIndex": 0
                    }
                  ]
                }
              ]
            }
            """;

        var jsonRes = SyllabusParser.Parse(SyllabusFormat.Json, jsonBank);
        jsonRes.Valid.Should().BeTrue();
        jsonRes.Errors.Should().BeEmpty();
        jsonRes.Blueprint!.Mode.Should().Be("question_bank");
        jsonRes.Blueprint.CefrLevel.Should().Be(CefrLevel.A2);

        const string mdOutline = """
            ---
            title: StartUp B2 Midterm Outline
            cefrLevel: B2
            recommendedDurationMinutes: 60
            ---

            ## Unit U01: Workplace Innovation
            Objectives:
            - Discuss remote collaboration
            - Use complex clauses

            ## Unit U02: Sustainable Supply Chains
            Objectives:
            - Analyze trade-offs
            """;

        var mdRes = SyllabusParser.Parse(SyllabusFormat.Markdown, mdOutline);
        mdRes.Valid.Should().BeTrue();
        mdRes.Blueprint!.Mode.Should().Be("outline_only");
        mdRes.Blueprint.Units.Should().HaveCount(2);

        const string mdBank = """
            ---
            title: KET Reading Markdown
            cefrLevel: A2
            ---

            ## Unit U01: Notices
            Objectives:
            - Read signs

            ### Question Q1
            - skill: reading
            - type: mcq
            - prompt: Pool opens at 7 AM. When can you swim?
            - options:
              - * From 7 AM
              - Only at night
              - Never
            - explanation: Opens at 7 AM.
            """;

        var mdBankRes = SyllabusParser.Parse(SyllabusFormat.Markdown, mdBank);
        mdBankRes.Valid.Should().BeTrue();
        mdBankRes.Blueprint!.Mode.Should().Be("question_bank");
        mdBankRes.Blueprint.Units[0].Questions[0].CorrectOptionIndex.Should().Be(0);

        const string csvBank = """
            title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
            Mixed Bank,B1,30,U01,Shopping,Read signs;Compare prices,Q1,reading,mcq,"When is pastry free?","Before 10 a.m.|After 10 p.m.|Sunday only",0,,,"Sign says before 10 a.m."
            Mixed Bank,B1,30,U01,Shopping,Use prepositions,Q2,reading,open_cloze,"Thanks ___ coming.",,,for,,"Use 'for'."
            """;

        var csvRes = SyllabusParser.Parse(SyllabusFormat.Csv, csvBank);
        csvRes.Valid.Should().BeTrue();
        csvRes.Blueprint!.Units.Should().HaveCount(1);
        csvRes.Blueprint.Units[0].Questions.Should().HaveCount(2);
    }

    [Fact]
    public void Parse_MalformedJsonAndMissingFieldsCsv_ReturnDetailedErrors()
    {
        const string malformedJson = """
            {
              "title": "Broken",
              "cefrLevel": "A2",
              "units": [
                { "unitCode": "U01", "topic": "Test", "questions": [ { "skill": "reading", } ]
            """;

        var jsonRes = SyllabusParser.Parse(SyllabusFormat.Json, malformedJson);
        jsonRes.Valid.Should().BeFalse();
        jsonRes.Errors.Should().NotBeEmpty();
        jsonRes.Errors[0].Code.Should().Be("INVALID_JSON");

        const string missingFieldsCsv = """
            title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
            Invalid Syllabus,A2,30,U01,Empty Prompt,Obj1,MF-01,reading,mcq,,"A|B|C",0,,,"Prompt missing."
            Invalid Syllabus,A2,30,U02,Bad Skill,Obj2,MF-02,invalid_skill,mcq,"Choose one.","A|B|C",1,,,"Invalid skill."
            Invalid Syllabus,A2,30,U03,Bad Index,Obj3,MF-03,reading,mcq,"Select valid.","A|B|C",5,,,"Index out of bounds."
            """;

        var csvRes = SyllabusParser.Parse(SyllabusFormat.Csv, missingFieldsCsv);
        csvRes.Valid.Should().BeFalse();
        csvRes.Errors.Count.Should().BeGreaterThanOrEqualTo(3);
        csvRes.Errors.Select(e => e.Line).Should().Contain([2, 3, 4]);
    }

    [Fact]
    public void Parse_Exceeding2MbOrEmpty_ReturnsErrors()
    {
        var emptyRes = SyllabusParser.Parse(SyllabusFormat.Json, "   ");
        emptyRes.Valid.Should().BeFalse();
        emptyRes.Errors.Should().ContainSingle(e => e.Code == "EMPTY_CONTENT");

        var oversized = new string('a', 2 * 1024 * 1024 + 100);
        var oversizedRes = SyllabusParser.Parse(SyllabusFormat.Json, oversized);
        oversizedRes.Valid.Should().BeFalse();
        oversizedRes.Errors.Should().ContainSingle(e => e.Code == "PAYLOAD_TOO_LARGE");
    }

    [Fact]
    public void Parse_Utf8BomFrontMatterAndFourSpaceMarkdownOptions_ParseCleanly()
    {
        const string mdOutlineWithBom = "\uFEFF" + """
            ---
            title: BOM Outline Syllabus
            cefrLevel: B1
            recommendedDurationMinutes: 40
            ---

            ## Unit U01: Travel Plans
            Objectives:
            - Discuss future arrangements
            """;

        var bomOutlineRes = SyllabusParser.Parse(SyllabusFormat.Markdown, mdOutlineWithBom);
        bomOutlineRes.Valid.Should().BeTrue();
        bomOutlineRes.Errors.Should().BeEmpty();
        bomOutlineRes.Blueprint!.Title.Should().Be("BOM Outline Syllabus");
        bomOutlineRes.Blueprint.CefrLevel.Should().Be(CefrLevel.B1);
        bomOutlineRes.Blueprint.Mode.Should().Be("outline_only");

        const string mdFourSpaceOptions = "\uFEFF" + """
            ---
            title: 4-Space Options Markdown
            cefrLevel: A2
            ---

            ## Unit U01: Daily Routines
            ### Question Q1
            - skill: reading
            - type: mcq
            - prompt: When does the library open?
            - options:
                - * At 8:00 AM
                - At midnight
                - Only on Sundays
            - explanation: Opens at 8:00 AM.

            ### Question Q2
            - skill: reading
            - type: mcq
            - prompt: Where can you borrow books?
            - options:
            	- Reception desk
            	- * Main counter
            	- Parking lot
            - explanation: Borrow books at the main counter.
            """;

        var fourSpaceRes = SyllabusParser.Parse(SyllabusFormat.Markdown, mdFourSpaceOptions);
        fourSpaceRes.Valid.Should().BeTrue();
        fourSpaceRes.Errors.Should().BeEmpty();
        fourSpaceRes.Blueprint!.Mode.Should().Be("question_bank");
        fourSpaceRes.Blueprint.Units[0].Questions.Should().HaveCount(2);
        fourSpaceRes.Blueprint.Units[0].Questions[0].Options.Should().Equal("At 8:00 AM", "At midnight", "Only on Sundays");
        fourSpaceRes.Blueprint.Units[0].Questions[0].CorrectOptionIndex.Should().Be(0);
        fourSpaceRes.Blueprint.Units[0].Questions[1].Options.Should().Equal("Reception desk", "Main counter", "Parking lot");
        fourSpaceRes.Blueprint.Units[0].Questions[1].CorrectOptionIndex.Should().Be(1);
    }
}
