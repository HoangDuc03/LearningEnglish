using System.Text.Json;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Seeding;

public static class SampleSyllabusSeeder
{
    public static async Task SeedAsync(AppDbContext db, CancellationToken ct)
    {
        var existingList = await db.SyllabusTemplates
            .Where(t => t.IsSampleTemplate)
            .Select(t => t.Id)
            .ToListAsync(ct);
        var existingIds = existingList.ToHashSet();

        var now = DateTimeOffset.UtcNow;
        var templates = BuildAll6Templates(now)
            .Where(t => !existingIds.Contains(t.Id))
            .ToList();

        if (templates.Count > 0)
        {
            await db.SyllabusTemplates.AddRangeAsync(templates, ct);
            await db.SaveChangesAsync(ct);
        }
    }

    private static IReadOnlyList<SyllabusTemplate> BuildAll6Templates(DateTimeOffset now)
    {
        const string a1JsonRaw = """
            {
              "title": "Cambridge A2 Key (KET) Sample Mock",
              "cefrLevel": "A2",
              "recommendedDurationMinutes": 45,
              "units": [
                {
                  "unitCode": "KET-P1-R",
                  "topic": "Everyday Notices, Cloze & Comprehension",
                  "objectives": [
                    "Understand short real-world notices and messages (Part 1)",
                    "Select A2 vocabulary in factual cloze texts (Part 4)",
                    "Complete 1-word grammar gaps in emails (Part 5)"
                  ],
                  "questions": [
                    {
                      "questionId": "KET-R1-01",
                      "skill": "reading",
                      "type": "mcq",
                      "prompt": "Notice: 'LIBRARY CLOSED ON FRIDAY FOR CLEANING. RETURN BOOKS IN THE BOX OUTSIDE.' What should students do on Friday?",
                      "options": [
                        "Leave their books in the outside box",
                        "Wait until Monday to return books",
                        "Go inside the library to clean"
                      ],
                      "correctOptionIndex": 0,
                      "explanation": "The notice explicitly instructs returning books in the box outside on Friday."
                    },
                    {
                      "questionId": "KET-R4-01",
                      "skill": "reading",
                      "type": "mc_cloze",
                      "prompt": "The museum is very ___ with tourists during the summer holidays.",
                      "options": ["popular", "heavy", "careful"],
                      "correctOptionIndex": 0,
                      "explanation": "'Popular with' is the standard A2 collocation meaning liked by many people."
                    },
                    {
                      "questionId": "KET-R5-01",
                      "skill": "reading",
                      "type": "open_cloze",
                      "prompt": "Hi Sam, thanks ___ inviting me to your birthday picnic next Saturday!",
                      "acceptedAnswers": ["for"],
                      "explanation": "The verb 'thank' takes the preposition 'for' before a gerund."
                    }
                  ]
                },
                {
                  "unitCode": "KET-P1-W",
                  "topic": "Guided Email & Picture Story (Parts 6-7)",
                  "objectives": ["Write a 25+ word email responding to 3 prompts"],
                  "questions": [
                    {
                      "questionId": "KET-W6-01",
                      "skill": "writing",
                      "type": "guided_email",
                      "prompt": "Write an email (25-35 words) to your friend Alex: say what time you want to meet tomorrow, where to meet, and what to bring.",
                      "minWords": 25,
                      "maxWords": 60
                    }
                  ]
                },
                {
                  "unitCode": "KET-P2-L",
                  "topic": "Everyday Dialogues & Form Completion",
                  "objectives": ["Extract key facts from short dialogues (Part 1)"],
                  "questions": [
                    {
                      "questionId": "KET-L1-01",
                      "skill": "listening",
                      "type": "mcq",
                      "audioScript": "Woman: Did you take the train to work today, Ben? Man: No, the station was crowded, so I rode my bike instead.",
                      "prompt": "How did Ben travel to work today?",
                      "options": ["By bicycle", "By train", "By bus"],
                      "correctOptionIndex": 0,
                      "explanation": "Ben says he rode his bike instead of taking the train."
                    }
                  ]
                },
                {
                  "unitCode": "KET-P3-S",
                  "topic": "Personal Interview & Hobbies Discussion",
                  "objectives": ["Answer everyday personal questions across 4 interactive turns"],
                  "questions": [
                    {
                      "questionId": "KET-S1-01",
                      "skill": "speaking",
                      "type": "dialogue_qa",
                      "prompt": "Let's talk about your free time. What hobbies do you enjoy on weekends, and why?",
                      "dialogueTurns": 4
                    }
                  ]
                }
              ]
            }
            """;

        const string a2MarkdownRaw = """
            ---
            title: Cambridge A2 Key (KET) Sample Mock
            cefrLevel: A2
            recommendedDurationMinutes: 45
            ---

            ## Unit KET-P1-R: Everyday Notices, Cloze & Comprehension
            Objectives:
            - Understand short real-world notices and messages (Part 1)
            - Complete 1-word grammar gaps in emails (Part 5)

            ### Question KET-R1-01
            - skill: reading
            - type: mcq
            - prompt: Notice: 'SWIMMING POOL OPENS AT 7 AM ON WEEKENDS.' When can you swim on Sunday?
            - options:
              - * From 7:00 AM
              - Only in the afternoon
              - Never on Sundays
            - explanation: Weekends include Saturday and Sunday, opening at 7 AM.

            ### Question KET-R5-01
            - skill: reading
            - type: open_cloze
            - prompt: I usually go to school ___ bus because it is fast.
            - acceptedAnswers: by
            - explanation: Transport means without an article use 'by' (by bus).

            ## Unit KET-P1-W: Guided Email (Part 6)
            Objectives:
            - Write a 25+ word email responding to a friend

            ### Question KET-W6-01
            - skill: writing
            - type: guided_email
            - minWords: 25
            - prompt: Write an email (25-35 words) to your friend Sam inviting them to a movie this weekend.
            """;

        const string a3CsvRaw = """
            title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
            Cambridge A2 Key (KET) Sample Mock,A2,45,KET-P1-R,Everyday Notices & Cloze,Understand signs;Use A2 grammar,KET-R1-01,reading,mcq,"Sign: 'NO FOOD OR DRINK IN THIS ROOM.' Where can you see this sign?","In a computer lab|At a restaurant|In a supermarket",0,,,"Food and drink are banned in labs or libraries, not restaurants."
            Cambridge A2 Key (KET) Sample Mock,A2,45,KET-P1-R,Everyday Notices & Cloze,Understand signs;Use A2 grammar,KET-R5-01,reading,open_cloze,"There ___ three bedrooms in my new apartment.",,,are,,"Plural noun 'three bedrooms' requires 'are'."
            Cambridge A2 Key (KET) Sample Mock,A2,45,KET-P1-W,Guided Email,Write 25+ word email,KET-W6-01,writing,guided_email,"Write a 25-35 word email to your cousin about your favorite hobby.",,,,25,"Assessed on Content, Organisation, and Language (0-5)."
            """;

        const string b1JsonRaw = """
            {
              "title": "StartUp 2 & 4 Cross-Level Travel & Workplace Review",
              "cefrLevel": "B1",
              "recommendedDurationMinutes": 35,
              "units": [
                {
                  "unitCode": "SU2-U08",
                  "topic": "How was your vacation? (StartUp 2 - A2)",
                  "objectives": ["Simple past regular and irregular verbs", "Travel and holiday vocabulary"],
                  "questions": [
                    {
                      "questionId": "SU2-U08-01",
                      "skill": "reading",
                      "type": "mcq",
                      "prompt": "Last summer we ___ to Da Nang by train and stayed near the beach.",
                      "options": ["traveled", "traveling", "travels"],
                      "correctOptionIndex": 0,
                      "explanation": "'Last summer' indicates completed past time, requiring past simple 'traveled'."
                    }
                  ]
                },
                {
                  "unitCode": "SU4-U03",
                  "topic": "How well do you work together? (StartUp 4 - B1)",
                  "objectives": ["Workplace conflict resolution vocabulary", "Making polite suggestions and reporting imperatives"],
                  "targetQuestionCount": 3,
                  "questions": []
                }
              ]
            }
            """;

        const string b2MarkdownRaw = """
            ---
            title: StartUp Levels 1-8 Topic Outline Sample
            cefrLevel: B1
            recommendedDurationMinutes: 30
            ---

            ## Unit SU4-U01: What are your favorite things? (StartUp 4 - B1)
            Objectives:
            - Restrictive relative clauses (who, which, that)
            - Describing personal interests and objects

            ## Unit SU4-U02: What is the weather like? (StartUp 4 - B1)
            Objectives:
            - Modals for conclusions (must, may, might, could)
            - Cause and effect with so/such...that
            """;

        const string b3CsvRaw = """
            title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
            StartUp Multi-Level Review,B1,30,SU4-U01,What are your favorite things?,Restrictive relative clauses;Personal interests,SU4-U01-01,reading,mcq,"The camera ___ I bought last week takes crystal-clear photos.","which|who|where",0,,,"Use 'which' (or 'that') for objects like 'camera'."
            StartUp Multi-Level Review,B1,30,SU4-U02,What is the weather like?,Modals of deduction;Extreme weather,SU4-U02-01,reading,open_cloze,"The streets are completely flooded; it ___ have rained heavily all night.",,,must,,"Use 'must have + past participle' for strong logical deduction about the past."
            StartUp Multi-Level Review,B1,30,SU4-U03,How well do you work together?,Teamwork;Conflict resolution,SU4-U03-01,speaking,dialogue_qa,"Describe a time you solved a problem in a team. What did you suggest?",,,,,"5-turn B1 conversational Q&A dialogue."
            """;

        return
        [
            new SyllabusTemplate
            {
                Id = SeedIds.FromKey("syllabus-sample:A1"),
                OwnerUserId = null,
                Title = "Cambridge A2 Key (KET) Sample Mock (JSON)",
                Description = "Full 4-skill Cambridge A2 Key (KET) mock blueprint in canonical JSON format.",
                SourceFormat = SyllabusFormat.Json,
                CefrMin = CefrLevel.A2,
                CefrMax = CefrLevel.A2,
                IsSampleTemplate = true,
                SuggestedDurationSec = 45 * 60,
                BlueprintJson = WrapBlueprint("A1", "Cambridge A2 Key (KET) Sample Mock", "A2", 45, "question_bank", a1JsonRaw),
                CreatedAtUtc = now
            },
            new SyllabusTemplate
            {
                Id = SeedIds.FromKey("syllabus-sample:A2"),
                OwnerUserId = null,
                Title = "Cambridge A2 Key (KET) Sample Mock (Markdown)",
                Description = "Human-readable Cambridge A2 Key (KET) Reading & Writing sample in Markdown format.",
                SourceFormat = SyllabusFormat.Markdown,
                CefrMin = CefrLevel.A2,
                CefrMax = CefrLevel.A2,
                IsSampleTemplate = true,
                SuggestedDurationSec = 45 * 60,
                BlueprintJson = WrapBlueprint("A2", "Cambridge A2 Key (KET) Sample Mock", "A2", 45, "question_bank", a2MarkdownRaw),
                CreatedAtUtc = now
            },
            new SyllabusTemplate
            {
                Id = SeedIds.FromKey("syllabus-sample:A3"),
                OwnerUserId = null,
                Title = "Cambridge A2 Key (KET) Sample Mock (CSV)",
                Description = "Spreadsheet-ready Cambridge A2 Key (KET) sample items in CSV format.",
                SourceFormat = SyllabusFormat.Csv,
                CefrMin = CefrLevel.A2,
                CefrMax = CefrLevel.A2,
                IsSampleTemplate = true,
                SuggestedDurationSec = 45 * 60,
                BlueprintJson = WrapBlueprint("A3", "Cambridge A2 Key (KET) Sample Mock", "A2", 45, "question_bank", a3CsvRaw),
                CreatedAtUtc = now
            },
            new SyllabusTemplate
            {
                Id = SeedIds.FromKey("syllabus-sample:B1"),
                OwnerUserId = null,
                Title = "StartUp 2 & 4 Cross-Level Hybrid (JSON)",
                Description = "Hybrid StartUp Level 2 & Level 4 blueprint mixing explicit questions with AI-synthesized objectives.",
                SourceFormat = SyllabusFormat.Json,
                CefrMin = CefrLevel.A2,
                CefrMax = CefrLevel.B1,
                IsSampleTemplate = true,
                SuggestedDurationSec = 35 * 60,
                BlueprintJson = WrapBlueprint("B1", "StartUp 2 & 4 Cross-Level Travel & Workplace Review", "B1", 35, "hybrid", b1JsonRaw),
                CreatedAtUtc = now
            },
            new SyllabusTemplate
            {
                Id = SeedIds.FromKey("syllabus-sample:B2"),
                OwnerUserId = null,
                Title = "StartUp Levels 1-8 Topic Outline Sample (Markdown)",
                Description = "Outline-only StartUp curriculum blueprint where AI synthesizes balanced questions from unit objectives.",
                SourceFormat = SyllabusFormat.Markdown,
                CefrMin = CefrLevel.B1,
                CefrMax = CefrLevel.B1,
                IsSampleTemplate = true,
                SuggestedDurationSec = 30 * 60,
                BlueprintJson = WrapBlueprint("B2", "StartUp Levels 1-8 Topic Outline Sample", "B1", 30, "outline_only", b2MarkdownRaw),
                CreatedAtUtc = now
            },
            new SyllabusTemplate
            {
                Id = SeedIds.FromKey("syllabus-sample:B3"),
                OwnerUserId = null,
                Title = "StartUp Multi-Level Review Sample (CSV)",
                Description = "Cross-skill StartUp B1 grammar and speaking review template in CSV format.",
                SourceFormat = SyllabusFormat.Csv,
                CefrMin = CefrLevel.B1,
                CefrMax = CefrLevel.B1,
                IsSampleTemplate = true,
                SuggestedDurationSec = 30 * 60,
                BlueprintJson = WrapBlueprint("B3", "StartUp Multi-Level Review", "B1", 30, "question_bank", b3CsvRaw),
                CreatedAtUtc = now
            }
        ];
    }

    private static string WrapBlueprint(
        string code,
        string title,
        string cefrLevel,
        int recommendedDurationMinutes,
        string mode,
        string rawSampleContent)
    {
        return JsonSerializer.Serialize(new
        {
            templateCode = code,
            title,
            cefrLevel,
            recommendedDurationMinutes,
            mode,
            rawSampleContent
        });
    }
}
