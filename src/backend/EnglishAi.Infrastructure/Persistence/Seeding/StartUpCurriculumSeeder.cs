using System.Text.Json;
using EnglishAi.Domain.Entities;
using EnglishAi.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace EnglishAi.Infrastructure.Persistence.Seeding;

public static class StartUpCurriculumSeeder
{
    private sealed record UnitSeed(
        CefrLevel Cefr,
        short StartupLevel,
        short UnitNumber,
        string Title,
        string Themes,
        string[] Vocab,
        string[] Grammar,
        string GseRange);

    public static string BuildSlug(short startupLevel, short unitNumber) =>
        $"startup-{startupLevel}-u{unitNumber:D2}";

    public static async Task SeedAsync(AppDbContext db, CancellationToken ct)
    {
        var existingList = await db.CurriculumTopics
            .Select(t => t.Slug)
            .ToListAsync(ct);
        var existingSlugs = existingList.ToHashSet(StringComparer.OrdinalIgnoreCase);

        var now = DateTimeOffset.UtcNow;
        var toAdd = new List<CurriculumTopic>();

        foreach (var item in GetAll80Units())
        {
            var slug = BuildSlug(item.StartupLevel, item.UnitNumber);
            if (existingSlugs.Contains(slug))
            {
                continue;
            }

            toAdd.Add(new CurriculumTopic
            {
                Id = SeedIds.FromKey($"topic:{slug}"),
                CefrLevel = item.Cefr,
                StartupLevel = item.StartupLevel,
                UnitNumber = item.UnitNumber,
                Slug = slug,
                Title = $"L{item.StartupLevel}.U{item.UnitNumber:D2}: {item.Title}",
                Description = $"StartUp Level {item.StartupLevel} Unit {item.UnitNumber} ({item.Cefr}) — {item.Themes}",
                VocabularyFocusJson = JsonSerializer.Serialize(item.Vocab),
                GrammarFocusJson = JsonSerializer.Serialize(item.Grammar),
                GseRange = item.GseRange,
                IsSystemSeed = true,
                CreatedAtUtc = now
            });
        }

        if (toAdd.Count > 0)
        {
            await db.CurriculumTopics.AddRangeAsync(toAdd, ct);
            await db.SaveChangesAsync(ct);
        }
    }

    private static IReadOnlyList<UnitSeed> GetAll80Units() =>
    [
        // Level 1 (A1 | GSE 22-33)
        new(CefrLevel.A1, 1, 1, "How's it going?", "Greetings, introductions, work",
            ["Meet & greet", "Occupations", "Office items", "Countries"],
            ["Statements with be", "Articles a/an", "Regular plurals", "need/have"], "22-33"),
        new(CefrLevel.A1, 1, 2, "Who are they?", "Family, personal relationships",
            ["Family members", "General relationships"],
            ["Possessive adjectives", "who/what questions", "Negative & yes/no be"], "22-33"),
        new(CefrLevel.A1, 1, 3, "What a beautiful home!", "Homes, rooms, neighborhood",
            ["Rooms", "Furniture", "Kitchen/house items", "Neighborhood"],
            ["Adjective + noun", "Prepositions of location", "there is/are", "where + be"], "22-33"),
        new(CefrLevel.A1, 1, 4, "Where are you now?", "Dates, communication, transit",
            ["Calendar", "Ways to connect", "Transportation"],
            ["When + be", "Prepositions of time", "Affirmative/negative imperatives"], "22-33"),
        new(CefrLevel.A1, 1, 5, "Do I need an umbrella?", "Weather, seasons, shopping",
            ["Weather", "Temperature", "Seasons", "Clothing items"],
            ["Regular & irregular plurals", "Asking about prices"], "22-33"),
        new(CefrLevel.A1, 1, 6, "What do you like to do?", "Hobbies, music, free time",
            ["Music genres", "Personal interests", "Free-time activities"],
            ["Simple present (affirmative, negative, yes/no, wh- questions)"], "22-33"),
        new(CefrLevel.A1, 1, 7, "Are you ready to order?", "Food, beverages, dining out",
            ["Food groups", "Restaurant items", "Meals"],
            ["Count/non-count nouns", "some/any", "can/could for requests"], "22-33"),
        new(CefrLevel.A1, 1, 8, "Do you have a reservation?", "Hotels, housing, city places",
            ["Hotels", "Travel reservations", "Rooms & places in town"],
            ["There is/are questions", "like/want/need + infinitive", "at/on/in"], "22-33"),
        new(CefrLevel.A1, 1, 9, "Is everything OK?", "Devices, everyday activities",
            ["Electronics", "Personal items", "Daily actions"],
            ["Possessive nouns", "this/that/these/those", "Present continuous", "Frequency adverbs"], "22-33"),
        new(CefrLevel.A1, 1, 10, "How was your weekend?", "Past weekend activities",
            ["Weekend chores", "Leisure activities", "Past time expressions"],
            ["Simple past of be (was/were)", "Simple past regular & irregular verbs"], "22-33"),

        // Level 2 (A2 | GSE 30-37)
        new(CefrLevel.A2, 2, 1, "What do you do?", "Jobs, commuting, routines",
            ["Occupations", "Commuting", "Workplace tasks"],
            ["Review of simple present (be & action verbs)", "Yes/no & wh- questions"], "30-37"),
        new(CefrLevel.A2, 2, 2, "Who's that?", "Appearance, personality",
            ["Physical appearance", "Personality adjectives"],
            ["Descriptive adjectives", "Modifiers (very, quite)", "be like vs look like"], "30-37"),
        new(CefrLevel.A2, 2, 3, "What are you doing today?", "Daily schedules, appointments",
            ["Calendar actions", "Schedules", "Time expressions"],
            ["Present continuous (statements/questions) vs simple present"], "30-37"),
        new(CefrLevel.A2, 2, 4, "Whose phone is this?", "Personal gadgets, property",
            ["Tech gadgets", "Everyday objects", "Shopping"],
            ["Possessive pronouns (mine, yours)", "whose questions"], "30-37"),
        new(CefrLevel.A2, 2, 5, "Any plans for the weekend?", "Weekend plans, invitations",
            ["Leisure events", "Invitations", "Social plans"],
            ["Present continuous for future arrangements", "Making/accepting invitations"], "30-37"),
        new(CefrLevel.A2, 2, 6, "Are you OK?", "Health, remedies, routines",
            ["Body parts", "Illnesses", "Injuries", "Home remedies"],
            ["Adverbs of frequency", "should/shouldn't for advice"], "30-37"),
        new(CefrLevel.A2, 2, 7, "How do I get there?", "City transit, directions",
            ["Public transport", "Landmarks", "Directions"],
            ["Imperatives for directions", "have to / can for possibility/necessity"], "30-37"),
        new(CefrLevel.A2, 2, 8, "How was your vacation?", "Holidays, travel stories",
            ["Tourist activities", "Destinations", "Weather"],
            ["Simple past (was/were + regular/irregular verbs) in narratives"], "30-37"),
        new(CefrLevel.A2, 2, 9, "What's for dinner?", "Cooking, groceries, menus",
            ["Foods", "Measurements", "Cooking verbs", "Restaurant menus"],
            ["How much / How many", "some/any review", "would like"], "30-37"),
        new(CefrLevel.A2, 2, 10, "Where are you going?", "Life milestones, future goals",
            ["Life events", "Dates", "Past/future time markers", "Goals"],
            ["Simple past questions", "be going to for future plans"], "30-37"),

        // Level 3 (A2+ -> Canonical A2 | GSE 34-43)
        new(CefrLevel.A2, 3, 1, "What's going on with you?", "Life updates, modern lifestyles",
            ["Personal news", "Life changes", "Lifestyle phrases"],
            ["Present continuous review", "Present perfect for recent changes"], "34-43"),
        new(CefrLevel.A2, 3, 2, "What do you think?", "Opinions, tech habits",
            ["Opinions", "Digital gadgets", "Preferences"],
            ["State vs action verbs", "Gerunds & infinitives for preferences"], "34-43"),
        new(CefrLevel.A2, 3, 3, "How was your weekend?", "Feelings, weekend stories",
            ["Participial adjectives (-ed/-ing)", "Feelings", "Activities"],
            ["Simple past vs past continuous (when/while)", "Present perfect experiences"], "34-43"),
        new(CefrLevel.A2, 3, 4, "Would you like something to eat?", "Dining, barbecues, food customs",
            ["Lunch/barbecue foods", "Partitives", "Containers"],
            ["Count/non-count (some/any/no)", "Quantifiers (too much/many, enough)"], "34-43"),
        new(CefrLevel.A2, 3, 5, "When can we meet?", "Workplace tech, scheduling",
            ["Office technology", "Hardware issues", "Meeting prep"],
            ["Could/should suggestions", "will/may/might likelihood", "have to/need to"], "34-43"),
        new(CefrLevel.A2, 3, 6, "How's your lunch? / Life Plans", "Dining reviews, changing plans",
            ["Cafes/food reviews", "Career qualifications", "Personal plans"],
            ["Future intentions (be going to, will, present continuous)", "Certainty"], "34-43"),
        new(CefrLevel.A2, 3, 7, "Where are you going? / What happened?", "Itineraries, unexpected events",
            ["Travel routes", "Emergencies", "Safety equipment"],
            ["Past perfect tense", "Narrative sequencing structures"], "34-43"),
        new(CefrLevel.A2, 3, 8, "What are you doing tonight?", "Entertainment, consumer choices",
            ["Entertainment plans", "Shopping", "Advertising", "Complaints"],
            ["Comparative & superlative adjectives/adverbs", "as...as comparisons"], "34-43"),
        new(CefrLevel.A2, 3, 9, "Where do you want to meet?", "Landmarks, memories",
            ["Meeting spots", "Childhood habits", "Milestones"],
            ["Used to and would for past habits"], "34-43"),
        new(CefrLevel.A2, 3, 10, "How long did you work there?", "Work history, rules & advice",
            ["Career duration", "Workplace rules", "Health advice"],
            ["Modals of advice & obligation (should, had better, must, have to)"], "34-43"),

        // Level 4 (B1 | GSE 41-51)
        new(CefrLevel.B1, 4, 1, "What are your favorite things?", "Interests, objects, fashion",
            ["Personal interests", "Accessories", "Descriptive adjectives"],
            ["Restrictive relative clauses", "Adjective order", "Zero article"], "41-51"),
        new(CefrLevel.B1, 4, 2, "What is the weather like?", "Climate, extreme weather",
            ["Weather phenomena", "Hazards", "Environmental impact"],
            ["Modals of deduction (must/may/might/could)", "Present perfect (simple & cont.)", "so/such...that"], "41-51"),
        new(CefrLevel.B1, 4, 3, "How well do you work together?", "Teamwork, workplace conflict",
            ["Workplace problems", "Communication", "Conflict resolution"],
            ["Object complements", "Making suggestions", "Imperatives in reported speech"], "41-51"),
        new(CefrLevel.B1, 4, 4, "How do you relax?", "Leisure, entertainment, media",
            ["Ways to connect", "Movie genres", "Media habits"],
            ["Used to / would", "so/neither/too/either", "Present & past passives"], "41-51"),
        new(CefrLevel.B1, 4, 5, "What are we eating?", "Cuisine, restaurants, nutrition",
            ["Restaurant service", "Menus", "Party foods"],
            ["Tag questions", "would rather / would prefer", "Advanced quantifiers"], "41-51"),
        new(CefrLevel.B1, 4, 6, "How do you stay healthy? / Making a Living", "Wellness, fitness, careers",
            ["Fitness", "Employment terms", "Professional skills"],
            ["Gerunds & infinitives as subjects/objects", "Causatives (make, have, get, let)"], "41-51"),
        new(CefrLevel.B1, 4, 7, "How do you do this? / Innovation", "Processes, tech design",
            ["Instructions", "Breakthroughs", "Design concepts"],
            ["Passive voice across tenses", "Defining & non-defining relative clauses"], "41-51"),
        new(CefrLevel.B1, 4, 8, "How are you feeling? / Going Places", "Emotions, empathy, travel",
            ["Feelings", "Empathy", "Tourism impact", "Navigation"],
            ["Future time clauses", "Future continuous & future perfect"], "41-51"),
        new(CefrLevel.B1, 4, 9, "Can you tell me a story? / Perspectives", "Storytelling, news, viewpoints",
            ["Narratives", "Media reporting", "Global trends"],
            ["Reported speech (statements, questions, commands)", "Reporting verbs"], "41-51"),
        new(CefrLevel.B1, 4, 10, "What will the future bring? / What if?", "Predictions, dilemmas, future",
            ["Tech trends", "Dilemmas", "Environmental challenges"],
            ["Second conditional (present/future unreal)", "Noun clauses with that"], "41-51"),

        // Level 5 (B1+ -> Canonical B1 | GSE 48-58)
        new(CefrLevel.B1, 5, 1, "How was your trip?", "Weather impacts, wildlife",
            ["Bad weather effects (get soaked/stuck)", "Animals"],
            ["Get for change & get-passive", "so/such", "though/although/even though"], "48-58"),
        new(CefrLevel.B1, 5, 2, "What skills are you looking for?", "Hiring, job qualifications",
            ["Career advancement", "Employee traits", "Networking"],
            ["Reported speech", "Defining relative clauses", "so / therefore"], "48-58"),
        new(CefrLevel.B1, 5, 3, "What's going on?", "Cultural events, TV/media",
            ["Networking events", "TV shows (finale, spoilers)", "Lifestyle"],
            ["Superlative adjectives", "Negative questions", "Adverbial intensifiers"], "48-58"),
        new(CefrLevel.B1, 5, 4, "What should I buy?", "E-commerce, consumer rights",
            ["Online shopping", "Coupon codes", "Return policies"],
            ["Embedded wh- questions", "think/imagine/wonder requests", "while/whereas"], "48-58"),
        new(CefrLevel.B1, 5, 5, "Do you belong to a gym?", "Fitness, injuries, sleep",
            ["Healthy living", "Symptoms", "Injuries", "Sleep habits"],
            ["Past intentions (was going to / planning on)", "so/too/neither/either", "Future plans"], "48-58"),
        new(CefrLevel.B1, 5, 6, "Has the criminal been caught?", "Crime, law, forensics",
            ["Law enforcement", "Crime types", "Legal process"],
            ["Past perfect", "Present perfect passive", "do/did verb substitutes", "Causatives"], "48-58"),
        new(CefrLevel.B1, 5, 7, "Did you see what she's wearing?", "Fashion, social image",
            ["Clothing details", "Styles", "Appearance descriptors"],
            ["Past modals of deduction (must/might/couldn't have)", "Participle clauses"], "48-58"),
        new(CefrLevel.B1, 5, 8, "Do I need to install something?", "Tech support, software",
            ["Software troubleshooting", "Hardware", "Digital tools"],
            ["Second & third unreal conditionals", "Wishes/regrets (wish / if only + past perfect)"], "48-58"),
        new(CefrLevel.B1, 5, 9, "Are you ready to walk away?", "Negotiations, altruism, choices",
            ["Negotiations", "Conflict", "Altruism", "Life decisions"],
            ["Have to / had better (not)", "Linking verbs + prepositions"], "48-58"),
        new(CefrLevel.B1, 5, 10, "How's everything?", "Living arrangements, milestones",
            ["Life updates", "Travel", "Personal milestones", "Social exchanges"],
            ["Integrated tense review (past/present/future) & narrative fluency"], "48-58"),

        // Level 6 (B2 | GSE 56-66)
        new(CefrLevel.B2, 6, 1, "What have you been watching?", "Movies, TV critique",
            ["Describing & analyzing films/TV series"],
            ["Present perfect continuous", "what-clauses for emphasis", "by + gerund"], "56-66"),
        new(CefrLevel.B2, 6, 2, "What's your return policy?", "Retail, loans, crowdfunding",
            ["Return policies", "Loans", "Financial agreements"],
            ["As long as / providing that / unless", "Past unreal conditional", "Contrast connectives"], "56-66"),
        new(CefrLevel.B2, 6, 3, "Have you seen a doctor?", "Healthcare, medical research",
            ["Flu symptoms (nauseous, fatigued)", "Injuries", "Treatments"],
            ["If I were you", "Past modals of advice/regret", "Reporting advice", "not only...but also"], "56-66"),
        new(CefrLevel.B2, 6, 4, "Are you doing anything special?", "Outdoors, park rules, nature",
            ["Park regulations", "Outdoor adventures (snorkel, raft)"],
            ["Be supposed to", "Future continuous", "Reduced restrictive relative clauses", "Future time clauses"], "56-66"),
        new(CefrLevel.B2, 6, 5, "What seems to be the problem?", "Tech troubleshooting",
            ["Tech failures (frozen, log-in failed)", "Tech support"],
            ["Past perfect continuous", "need + gerund/passive infinitive", "Cause/effect clauses"], "56-66"),
        new(CefrLevel.B2, 6, 6, "Where was it made?", "Craft, manufacturing, music",
            ["Materials", "Decorative objects", "Musical terms"],
            ["Present/past passive review", "Restrictive vs non-restrictive relative clauses", "General truths"], "56-66"),
        new(CefrLevel.B2, 6, 7, "When do you fly out? / How was your trip?", "Air travel, ecotourism",
            ["Flight/transit (terminal, connections)", "Ecotourism"],
            ["Comparative adjectives/adverbs + intensifiers", "Past perfect with by the time / once"], "56-66"),
        new(CefrLevel.B2, 6, 8, "How have you been?", "Social behavior, conflict",
            ["Interpersonal conflict", "Apologies", "Emotional states"],
            ["Perfect modals (should/could/might/must have)", "wish / if only"], "56-66"),
        new(CefrLevel.B2, 6, 9, "Would you mind helping me?", "Project workflow, requests",
            ["Writing/project stages (brainstorm, revise)", "Workplace ops"],
            ["Would/Do you mind", "Modals with passive (can be done / should be finished)"], "56-66"),
        new(CefrLevel.B2, 6, 10, "Has the city changed?", "Urban change, landmarks",
            ["Urban development (renovate, tear down, landmark)"],
            ["Emphatic do/did", "Past perfect with time clauses", "Comment relative clauses"], "56-66"),

        // Level 7 (B2+ -> Canonical B2 | GSE 64-75)
        new(CefrLevel.B2, 7, 1, "What's over there?", "Space, urban exploration, travel",
            ["Travel planning", "Space exploration", "Urban exploration"],
            ["Present perfect vs simple past", "Indefinite pronouns", "Types of adverbs"], "64-75"),
        new(CefrLevel.B2, 7, 2, "What's your superpower?", "Human potential, optimization",
            ["Superpowers", "Tech optimization", "Persistence (rage to master)"],
            ["Present & future real/unreal conditionals", "Modals of possibility/deduction"], "64-75"),
        new(CefrLevel.B2, 7, 3, "How'd you come up with that?", "Genius, inventions, discoveries",
            ["Accomplishments", "Inventions", "Phrasal verbs (ran into, pass up)"],
            ["Verb + gerund vs infinitive", "Verb + object + infinitive", "Past perfect continuous"], "64-75"),
        new(CefrLevel.B2, 7, 4, "Are you an animal person?", "Animal behavior, unusual traits",
            ["Unusual phenomena", "Animal behavior", "Emotions"],
            ["Passive voice nuances", "Descriptive clauses & modifiers", "Narrative cohesion"], "64-75"),
        new(CefrLevel.B2, 7, 5, "Is this going to work? / What is it worth?", "Entrepreneurship, valuation",
            ["Starting a business", "Entrepreneurship", "Financial value"],
            ["Future forms & hypothetical business outcomes", "Complex clauses"], "64-75"),
        new(CefrLevel.B2, 7, 6, "Can I have a raise?", "Compensation, workplace negotiation",
            ["Salaries", "Benefits", "Compensation", "Financial negotiation"],
            ["Modals & expressions of probability/certainty (likely to, doubtful that)", "Causatives"], "64-75"),
        new(CefrLevel.B2, 7, 7, "What are you going to do about it?", "Social advocacy, change",
            ["Social action", "Civic issues", "Personal responsibility"],
            ["Unreal conditionals", "Advanced adverbial clauses & modifiers"], "64-75"),
        new(CefrLevel.B2, 7, 8, "What's our story?", "Marketing, branding, ethics",
            ["Product launch", "Brand strategy", "Green products", "PR"],
            ["Impersonal/passive reporting structures (It is known that... / reported to have...)"], "64-75"),
        new(CefrLevel.B2, 7, 9, "Do you follow any sports?", "Athletics, performance, risk",
            ["Sports industry", "Athletic performance", "Risk idioms"],
            ["Complex subordination & advanced discourse markers"], "64-75"),
        new(CefrLevel.B2, 7, 10, "Remember when?", "Life milestones, retrospection",
            ["Milestones", "Memories", "Turning points", "Speculation"],
            ["Mixed narrative tense sequences (past perfect continuous + simple past)"], "64-75"),

        // Level 8 (C1 | GSE 73-84+)
        new(CefrLevel.C1, 8, 1, "Do you accept the challenge?", "Performance, drive, global issues",
            ["Achievement", "Initiative", "Oversight", "30-day challenges"],
            ["Noun clauses (subject/object/complement)", "Advanced future", "Preparatory it/here/there"], "73-84+"),
        new(CefrLevel.C1, 8, 2, "Are you a member?", "Stereotypes, fandom, communities",
            ["Stereotypes", "Fandom", "Bias (correlate, trigger, replicate)"],
            ["Passive (agent vs no agent)", "Causative verbs", "Active vs passive reporting"], "73-84+"),
        new(CefrLevel.C1, 8, 3, "How do you explain that?", "Mysteries, unexplained events",
            ["Urban legends", "Mysteries", "Investigation"],
            ["Past modals of speculation & expectation", "Passive modals", "Emphatic inversion"], "73-84+"),
        new(CefrLevel.C1, 8, 4, "Is it art?", "Street art, AI in art, creativity",
            ["Visual arts", "Street art", "Murals", "AI art", "Improvisation"],
            ["Substitution (so/not)", "Phrasal verbs", "Past perfect (simple & cont.)", "Subjunctive"], "73-84+"),
        new(CefrLevel.C1, 8, 5, "Say that again?", "Nuanced language, diplomacy",
            ["Slang", "Cultural communication (cringeworthy, solidarity)"],
            ["Subjunctive mood", "Embedded yes/no & wh- questions", "Hedging devices"], "73-84+"),
        new(CefrLevel.C1, 8, 6, "What are they hiding?", "Privacy, ethics, financial crime",
            ["Financial crime", "Secrecy (bribery, scandal, cover-up)"],
            ["Past modals of deduction", "Complex passive reporting structures"], "73-84+"),
        new(CefrLevel.C1, 8, 7, "So you think we should break up?", "Consumption, resources, tough choices",
            ["Resource management (outweigh, mitigate, debris, viable)"],
            ["Concessive clauses", "Contrast linkers", "Mixed & inverted conditionals"], "73-84+"),
        new(CefrLevel.C1, 8, 8, "Get it?", "Humor, sociology, evolution",
            ["Humor", "Evolution", "Social bonding (dominate, exclude)"],
            ["Cause & effect in participial phrases", "Relative clauses with quantifiers"], "73-84+"),
        new(CefrLevel.C1, 8, 9, "Can we talk about this?", "Conflict resolution, negotiation",
            ["Negotiations", "Competition", "Sensitive discussions"],
            ["Modals of probability/certainty", "Softening opinions & commentary clauses"], "73-84+"),
        new(CefrLevel.C1, 8, 10, "How do you feel?", "Emotional intelligence, life events",
            ["Grief", "Compassion", "Resilience (heartbroken, uplifting, savor)"],
            ["Psychological/emotional clause structures", "Advanced narrative cohesion"], "73-84+")
    ];
}
