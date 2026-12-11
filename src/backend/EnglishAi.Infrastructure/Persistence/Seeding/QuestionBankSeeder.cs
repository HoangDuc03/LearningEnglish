using System.Text.Json;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Seeding;

public static class QuestionBankSeeder
{
    public static async Task SeedAsync(AppDbContext db, CancellationToken ct)
    {
        var existingList = await db.QuestionBank
            .Where(q => q.SourceTag == "Seed")
            .Select(q => q.Id)
            .ToListAsync(ct);
        var existingIds = existingList.ToHashSet();

        var now = DateTimeOffset.UtcNow;
        var items = BuildCuratedItems(now)
            .Where(q => !existingIds.Contains(q.Id))
            .ToList();

        if (items.Count > 0)
        {
            await db.QuestionBank.AddRangeAsync(items, ct);
            await db.SaveChangesAsync(ct);
        }
    }

    private static Guid TopicId(short startupLevel, short unitNumber) =>
        SeedIds.FromKey($"topic:{StartUpCurriculumSeeder.BuildSlug(startupLevel, unitNumber)}");

    private static IReadOnlyList<QuestionBankItem> BuildCuratedItems(DateTimeOffset now) =>
    [
        // A1 (StartUp 1)
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A1:R:comp:1"),
            TopicId = TopicId(1, 3),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.A1,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Anna lives in a small apartment near the city park. It has two bedrooms, a bright kitchen, and a small balcony with flowers.",
            PromptText = "Where is Anna's apartment?",
            OptionsJson = JsonSerializer.Serialize(new[] { "Near the city park", "Next to the airport", "Inside a hotel" }),
            CorrectAnswer = "Near the city park",
            Explanation = "The passage says Anna lives in a small apartment near the city park.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A1:R:vocab:1"),
            TopicId = TopicId(1, 5),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.A1,
            SubMode = QuestionSubMode.Vocabulary,
            QuestionType = QuestionType.Mcq,
            PromptText = "It is raining outside today. Don't forget to take your ___!",
            OptionsJson = JsonSerializer.Serialize(new[] { "umbrella", "sandwich", "pillow" }),
            CorrectAnswer = "umbrella",
            Explanation = "An umbrella protects you from rain.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A1:R:struct:1"),
            TopicId = TopicId(1, 6),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.A1,
            SubMode = QuestionSubMode.SentenceStructure,
            QuestionType = QuestionType.OpenCloze,
            PromptText = "My brother ___ to listen to jazz music every evening.",
            OptionsJson = "[]",
            CorrectAnswer = "likes",
            Explanation = "Third-person singular 'My brother' takes 'likes' in the simple present.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A1:L:1"),
            TopicId = TopicId(1, 7),
            Skill = Skill.Listening,
            CefrLevel = CefrLevel.A1,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Waiter: Are you ready to order? Customer: Yes, I would like a cheese sandwich and a cup of green tea, please.",
            PromptText = "What drink does the customer order?",
            OptionsJson = JsonSerializer.Serialize(new[] { "Green tea", "Orange juice", "Black coffee" }),
            CorrectAnswer = "Green tea",
            Explanation = "The customer asks for a cup of green tea.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A1:W:1"),
            TopicId = TopicId(1, 10),
            Skill = Skill.Writing,
            CefrLevel = CefrLevel.A1,
            SubMode = QuestionSubMode.GuidedWriting,
            QuestionType = QuestionType.WritingPrompt,
            PromptText = "Write 20-30 words about what you did last Sunday with your family or friends.",
            OptionsJson = "[]",
            Explanation = "Use simple past verbs such as went, visited, cooked, and watched.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A1:S:1"),
            TopicId = TopicId(1, 1),
            Skill = Skill.Speaking,
            CefrLevel = CefrLevel.A1,
            SubMode = QuestionSubMode.Dialogue,
            QuestionType = QuestionType.SpeakingPrompt,
            PromptText = "Introduce yourself, say where you live, and describe your daily job or studies.",
            OptionsJson = "[]",
            Explanation = "Speak clearly using simple present statements with 'be' and everyday verbs.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },

        // A2 (Cambridge KET / StartUp 2 & 3)
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A2:R:comp:1"),
            TopicId = TopicId(2, 7),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.A2,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "NOTICE: City Museum Bus Stop is closed for road repairs until Thursday. Passengers should use the stop outside Central Library, 150 meters away.",
            PromptText = "Where should bus passengers wait until Thursday?",
            OptionsJson = JsonSerializer.Serialize(new[] { "Outside Central Library", "Inside City Museum", "At the train station" }),
            CorrectAnswer = "Outside Central Library",
            Explanation = "The notice instructs passengers to use the stop outside Central Library.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A2:R:vocab:1"),
            TopicId = TopicId(2, 8),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.A2,
            SubMode = QuestionSubMode.Vocabulary,
            QuestionType = QuestionType.Mcq,
            PromptText = "During our holiday in Hoi An, we bought colorful lanterns at the night ___.",
            OptionsJson = JsonSerializer.Serialize(new[] { "market", "factory", "hospital" }),
            CorrectAnswer = "market",
            Explanation = "Tourists shop for lanterns at a night market.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A2:R:struct:1"),
            TopicId = TopicId(3, 3),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.A2,
            SubMode = QuestionSubMode.SentenceStructure,
            QuestionType = QuestionType.OpenCloze,
            PromptText = "I was walking home when it suddenly ___ to rain.",
            OptionsJson = "[]",
            CorrectAnswer = "started",
            Explanation = "A past continuous background action ('was walking') is interrupted by simple past ('started').",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A2:L:1"),
            TopicId = TopicId(2, 5),
            Skill = Skill.Listening,
            CefrLevel = CefrLevel.A2,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.GapFill,
            PassageText = "Liam: Hi Maya, we are meeting at the cinema at 6:30 PM on Saturday. Don't forget to bring your student card for the discount.",
            PromptText = "Maya needs to bring her ___ card to get a cinema discount.",
            OptionsJson = "[]",
            CorrectAnswer = "student",
            Explanation = "Liam reminds Maya to bring her student card for the discount.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A2:W:1"),
            TopicId = TopicId(2, 5),
            Skill = Skill.Writing,
            CefrLevel = CefrLevel.A2,
            SubMode = QuestionSubMode.GuidedWriting,
            QuestionType = QuestionType.WritingPrompt,
            PromptText = "Write an email (25-40 words) to your friend Chris: invite Chris to a weekend picnic, say what time to meet, and say what food to bring.",
            OptionsJson = "[]",
            Explanation = "Cambridge KET Part 6 requires addressing all three bullet points clearly.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:A2:S:1"),
            TopicId = TopicId(3, 1),
            Skill = Skill.Speaking,
            CefrLevel = CefrLevel.A2,
            SubMode = QuestionSubMode.Dialogue,
            QuestionType = QuestionType.SpeakingPrompt,
            PromptText = "Tell me about your favorite weekend activity and who you usually do it with.",
            OptionsJson = "[]",
            Explanation = "Aim for 3-4 connected sentences with a clear reason.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },

        // B1 (StartUp 4 & 5)
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B1:R:comp:1"),
            TopicId = TopicId(4, 3),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.B1,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Remote teams often struggle when expectations are left unspoken. Setting a short weekly check-in helps colleagues align priorities early and resolve minor misunderstandings before they grow into major delays.",
            PromptText = "According to the passage, why is a weekly check-in useful for remote teams?",
            OptionsJson = JsonSerializer.Serialize(new[]
            {
                "It aligns priorities and resolves small issues early",
                "It eliminates the need for written documentation",
                "It replaces all project deadlines"
            }),
            CorrectAnswer = "It aligns priorities and resolves small issues early",
            Explanation = "The passage states weekly check-ins help align priorities and address minor misunderstandings early.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B1:R:vocab:1"),
            TopicId = TopicId(5, 4),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.B1,
            SubMode = QuestionSubMode.Vocabulary,
            QuestionType = QuestionType.Mcq,
            PromptText = "Before ordering electronics online, customers should check the store's ___ policy in case the item arrives damaged.",
            OptionsJson = JsonSerializer.Serialize(new[] { "return", "salary", "weather", "traffic" }),
            CorrectAnswer = "return",
            Explanation = "'Return policy' refers to the rules for sending back purchased goods.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B1:R:struct:1"),
            TopicId = TopicId(4, 10),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.B1,
            SubMode = QuestionSubMode.SentenceStructure,
            QuestionType = QuestionType.OpenCloze,
            PromptText = "If I ___ more free time, I would learn to play the acoustic guitar.",
            OptionsJson = "[]",
            CorrectAnswer = "had",
            Explanation = "Second conditional uses 'If + past simple (had), ... would + base verb'.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B1:L:1"),
            TopicId = TopicId(4, 7),
            Skill = Skill.Listening,
            CefrLevel = CefrLevel.B1,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Host: Today we're talking with Mia about solar-powered water filters. Mia, what inspired the design? Mia: We wanted a lightweight filter that rural clinics could assemble in under ten minutes without special tools.",
            PromptText = "What was Mia's main goal when designing the water filter?",
            OptionsJson = JsonSerializer.Serialize(new[]
            {
                "Easy assembly without special tools",
                "High-speed industrial manufacturing",
                "Replacing hospital electricity grids"
            }),
            CorrectAnswer = "Easy assembly without special tools",
            Explanation = "Mia explains they wanted a lightweight filter assembled in under ten minutes without special tools.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B1:W:1"),
            TopicId = TopicId(4, 3),
            Skill = Skill.Writing,
            CefrLevel = CefrLevel.B1,
            SubMode = QuestionSubMode.Essay,
            QuestionType = QuestionType.WritingPrompt,
            PromptText = "Write an article or short essay (90-130 words) explaining how clear communication improves teamwork at school or work.",
            OptionsJson = "[]",
            Explanation = "Include an introduction, two supporting points with examples, and a brief conclusion.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B1:S:1"),
            TopicId = TopicId(5, 8),
            Skill = Skill.Speaking,
            CefrLevel = CefrLevel.B1,
            SubMode = QuestionSubMode.Monologue,
            QuestionType = QuestionType.SpeakingPrompt,
            PromptText = "Describe a time you solved a technical or everyday problem. What happened and what would you do differently next time?",
            OptionsJson = "[]",
            Explanation = "Use narrative tenses and linking words such as 'first', 'eventually', and 'if I had known'.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },

        // B2 (StartUp 6 & 7)
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B2:R:comp:1"),
            TopicId = TopicId(6, 10),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.B2,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Adaptive reuse projects convert former industrial warehouses into mixed-use cultural hubs. Rather than tearing down historic brick structures, planners preserve architectural heritage while drastically cutting demolition waste.",
            PromptText = "What dual benefit of adaptive reuse is highlighted in the passage?",
            OptionsJson = JsonSerializer.Serialize(new[]
            {
                "Preserving heritage while reducing demolition waste",
                "Eliminating all urban traffic congestion",
                "Lowering electricity prices for rural towns"
            }),
            CorrectAnswer = "Preserving heritage while reducing demolition waste",
            Explanation = "The second sentence states it preserves architectural heritage while cutting demolition waste.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B2:R:vocab:1"),
            TopicId = TopicId(7, 8),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.B2,
            SubMode = QuestionSubMode.Vocabulary,
            QuestionType = QuestionType.Mcq,
            PromptText = "Consumers are increasingly skeptical of vague environmental claims, often criticizing companies for ___.",
            OptionsJson = JsonSerializer.Serialize(new[] { "greenwashing", "brainstorming", "daydreaming", "sightseeing" }),
            CorrectAnswer = "greenwashing",
            Explanation = "'Greenwashing' means making misleading claims about a product's environmental benefits.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B2:R:struct:1"),
            TopicId = TopicId(6, 8),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.B2,
            SubMode = QuestionSubMode.SentenceStructure,
            QuestionType = QuestionType.OpenCloze,
            PromptText = "You shouldn't ___ spoken so abruptly to the client during yesterday's call.",
            OptionsJson = "[]",
            CorrectAnswer = "have",
            Explanation = "Past modal of regret/criticism: 'shouldn't have + past participle'.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B2:L:1"),
            TopicId = TopicId(6, 7),
            Skill = Skill.Listening,
            CefrLevel = CefrLevel.B2,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Guide: Before we board the eco-ferry, please note that single-use plastics are prohibited on the reserve. Refill stations are located near the pier so everyone can stay hydrated responsibly.",
            PromptText = "Why are refill stations provided near the pier?",
            OptionsJson = JsonSerializer.Serialize(new[]
            {
                "Because single-use plastics are not allowed on the reserve",
                "Because the ferry does not carry any crew",
                "Because tap water is unavailable in the city"
            }),
            CorrectAnswer = "Because single-use plastics are not allowed on the reserve",
            Explanation = "Refill stations support visitors since single-use plastics are prohibited.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B2:W:1"),
            TopicId = TopicId(7, 5),
            Skill = Skill.Writing,
            CefrLevel = CefrLevel.B2,
            SubMode = QuestionSubMode.Essay,
            QuestionType = QuestionType.WritingPrompt,
            PromptText = "Write an essay (140-190 words) discussing whether governments should subsidize public transit rather than expanding urban highways.",
            OptionsJson = "[]",
            Explanation = "Balance both viewpoints with structured paragraphs and cohesive devices.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:B2:S:1"),
            TopicId = TopicId(7, 6),
            Skill = Skill.Speaking,
            CefrLevel = CefrLevel.B2,
            SubMode = QuestionSubMode.Dialogue,
            QuestionType = QuestionType.SpeakingPrompt,
            PromptText = "What factors matter most when negotiating flexible work arrangements or compensation in a modern company?",
            OptionsJson = "[]",
            Explanation = "Support your perspective with concrete criteria and hedged expressions.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },

        // C1 (StartUp 8)
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:C1:R:comp:1"),
            TopicId = TopicId(8, 7),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.C1,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Circular supply chains require manufacturers to internalize end-of-life recovery costs rather than externalizing them onto municipal waste systems. While initial retooling is capital-intensive, modular component design substantially mitigates long-term raw-material volatility.",
            PromptText = "What trade-off does the author identify in adopting modular circular supply chains?",
            OptionsJson = JsonSerializer.Serialize(new[]
            {
                "High upfront retooling cost offset by reduced long-term material volatility",
                "Lower municipal taxes paired with complete elimination of manufacturing",
                "Immediate short-term savings with higher landfill dependence"
            }),
            CorrectAnswer = "High upfront retooling cost offset by reduced long-term material volatility",
            Explanation = "The passage contrasts capital-intensive initial retooling against mitigated long-term raw-material volatility.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:C1:R:vocab:1"),
            TopicId = TopicId(8, 7),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.C1,
            SubMode = QuestionSubMode.Vocabulary,
            QuestionType = QuestionType.Mcq,
            PromptText = "Independent auditors warned that the long-term ecological risks far ___ the projected quarterly gains.",
            OptionsJson = JsonSerializer.Serialize(new[] { "outweigh", "applaud", "imitate", "postpone" }),
            CorrectAnswer = "outweigh",
            Explanation = "'Outweigh' means to be greater or more significant than another factor.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:C1:R:struct:1"),
            TopicId = TopicId(8, 3),
            Skill = Skill.Reading,
            CefrLevel = CefrLevel.C1,
            SubMode = QuestionSubMode.SentenceStructure,
            QuestionType = QuestionType.OpenCloze,
            PromptText = "Seldom ___ researchers encountered such an anomalous pattern across three independent datasets.",
            OptionsJson = "[]",
            CorrectAnswer = "have",
            Explanation = "Negative/restrictive adverbial 'Seldom' at the start triggers subject-auxiliary inversion ('Seldom have researchers encountered').",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:C1:L:1"),
            TopicId = TopicId(8, 4),
            Skill = Skill.Listening,
            CefrLevel = CefrLevel.C1,
            SubMode = QuestionSubMode.Comprehension,
            QuestionType = QuestionType.Mcq,
            PassageText = "Curator: What fascinates me about generative AI installations isn't whether algorithms mimic brushwork, but how artists curate constraints to provoke dialogue about authorship and civic memory.",
            PromptText = "What aspect of AI-assisted art does the curator emphasize?",
            OptionsJson = JsonSerializer.Serialize(new[]
            {
                "How artists use constraints to spark dialogue on authorship",
                "How algorithms replace physical museum buildings",
                "Why traditional brushwork is no longer taught"
            }),
            CorrectAnswer = "How artists use constraints to spark dialogue on authorship",
            Explanation = "The curator emphasizes curating constraints to provoke dialogue about authorship and civic memory.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:C1:W:1"),
            TopicId = TopicId(8, 6),
            Skill = Skill.Writing,
            CefrLevel = CefrLevel.C1,
            SubMode = QuestionSubMode.Essay,
            QuestionType = QuestionType.WritingPrompt,
            PromptText = "Write a proposal or analytical essay (220-260 words) evaluating how algorithmic transparency laws can balance corporate trade secrets with public accountability.",
            OptionsJson = "[]",
            Explanation = "Demonstrate C1 lexical precision, hedging, complex subordination, and cohesive argumentation.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        },
        new QuestionBankItem
        {
            Id = SeedIds.FromKey("qbank:C1:S:1"),
            TopicId = TopicId(8, 9),
            Skill = Skill.Speaking,
            CefrLevel = CefrLevel.C1,
            SubMode = QuestionSubMode.Dialogue,
            QuestionType = QuestionType.SpeakingPrompt,
            PromptText = "In high-stakes negotiations where two stakeholders hold opposing priorities, what rhetorical strategies foster consensus without sacrificing core principles?",
            OptionsJson = "[]",
            Explanation = "Use nuanced hedging, concessive clauses, and clear discourse markers.",
            SourceTag = "Seed",
            CreatedAtUtc = now
        }
    ];
}
