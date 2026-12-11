using System.Text.Json;
using System.Text.RegularExpressions;
using EnglishAi.Domain.Exceptions;

namespace EnglishAi.Infrastructure.Ai;

internal static partial class MockAiGateway
{
    public static T CompleteJson<T>(string systemPrompt, string userPrompt, JsonSerializerOptions jsonOptions)
    {
        var combined = $"{systemPrompt}\n{userPrompt}";
        var payload = BuildChatPayload(combined);
        var json = JsonSerializer.Serialize(payload, jsonOptions);
        var result = JsonSerializer.Deserialize<T>(json, jsonOptions);
        if (result is null)
        {
            throw new UpstreamAiException("Mock AI failed to serialize/deserialize payload.");
        }

        return result;
    }

    public static string Transcribe(Stream audioStream)
    {
        if (audioStream.CanSeek && audioStream.Length == 0)
        {
            throw new ValidationDomainException("Audio stream cannot be empty.");
        }

        return "Hello, I enjoy practicing English speaking and listening every day.";
    }

    public static byte[] SynthesizeSpeech(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            throw new ValidationDomainException("TTS input text cannot be empty.");
        }

        return OpenAiCompatibleGateway.CreateSineWaveWavBytes(sampleRate: 16000, durationSeconds: 1, frequencyHz: 440);
    }

    private static object BuildChatPayload(string promptText)
    {
        var lower = promptText.ToLowerInvariant();
        var cefr = DetectCefr(promptText);
        var topic = DetectTopic(promptText);

        if (lower.Contains("marker=vocabulary_enrich", StringComparison.Ordinal))
        {
            var wordMatch = Regex.Match(promptText, @"word=([^\r\n]+)", RegexOptions.IgnoreCase);
            var word = wordMatch.Success ? wordMatch.Groups[1].Value.Trim() : "vocabulary";
            return new
            {
                word,
                partOfSpeech = "noun",
                ipa = $"/{word.ToLowerInvariant()}/",
                englishMeaning = $"A practical {cefr} English word '{word}' used in {topic}.",
                vietnameseMeaning = $"Nghĩa của từ {word}",
                exampleSentence = $"She used the word \"{word}\" naturally during the conversation."
            };
        }

        if (lower.Contains("marker=vocabulary_deck", StringComparison.Ordinal))
        {
            var count = DetectInt(promptText, @"wordcount\s*=\s*(\d+)", 1, 25, 10);
            var pool = new (string Word, string Pos, string Ipa, string En, string Vi, string Ex)[]
            {
                ("schedule", "noun", "/ˈskedʒ.uːl/", "A plan of times when activities or tasks happen.", "Lịch trình", "Please check the schedule before the meeting."),
                ("commute", "verb", "/kəˈmjuːt/", "To travel regularly between home and work.", "Đi lại hằng ngày", "He commutes by bus every morning."),
                ("colleague", "noun", "/ˈkɒl.iːɡ/", "A person you work with in the same place.", "Đồng nghiệp", "My colleague shared helpful notes with me."),
                ("reservation", "noun", "/ˌrez.ərˈveɪ.ʃən/", "An arrangement to keep a table or room in advance.", "Sự đặt chỗ trước", "We made a dinner reservation for seven o'clock."),
                ("neighborhood", "noun", "/ˈneɪ.bər.hʊd/", "An area of a city where people live.", "Khu dân cư", "Our neighborhood has a lovely park."),
                ("convenient", "adjective", "/kənˈviː.ni.ənt/", "Easy to use and suitable for your plans.", "Thuận tiện", "The new subway station is very convenient."),
                ("recommend", "verb", "/ˌrek.əˈmend/", "To suggest something because it is good.", "Gợi ý, giới thiệu", "I recommend trying the local coffee shop."),
                ("experience", "noun", "/ɪkˈspɪə.ri.əns/", "Knowledge gained by doing or living through something.", "Trải nghiệm, kinh nghiệm", "Studying abroad was a memorable experience."),
                ("reliable", "adjective", "/rɪˈlaɪ.ə.bəl/", "Consistently good in quality and trustworthy.", "Đáng tin cậy", "She is a reliable partner on every project."),
                ("organize", "verb", "/ˈɔː.ɡə.naɪz/", "To arrange things in a clear, structured way.", "Tổ chức, sắp xếp", "They organize a weekly English club."),
                ("opportunity", "noun", "/ˌɒp.əˈtʃuː.nə.ti/", "A chance to do something positive or useful.", "Cơ hội", "This trip is a great opportunity to practice."),
                ("challenge", "noun", "/ˈtʃæl.ɪndʒ/", "Something difficult that tests your ability.", "Thử thách", "Speaking fluently is an exciting challenge.")
            };

            var words = Enumerable.Range(0, count)
                .Select(i =>
                {
                    var item = pool[i % pool.Length];
                    return new
                    {
                        word = item.Word,
                        partOfSpeech = item.Pos,
                        ipa = item.Ipa,
                        englishMeaning = item.En,
                        vietnameseMeaning = item.Vi,
                        exampleSentence = item.Ex
                    };
                })
                .ToArray();

            return new { words };
        }

        if (lower.Contains("marker=vocabulary_review", StringComparison.Ordinal))
        {
            var itemsMatch = Regex.Match(promptText, @"Items JSON:\s*(\[.*?\])\s*\r?\nRules:", RegexOptions.Singleline);
            var questions = new List<object>();
            if (itemsMatch.Success)
            {
                try
                {
                    using var doc = JsonDocument.Parse(itemsMatch.Groups[1].Value);
                    foreach (var el in doc.RootElement.EnumerateArray())
                    {
                        var cardId = el.GetProperty("cardId").GetString() ?? Guid.Empty.ToString();
                        var word = el.GetProperty("word").GetString() ?? "schedule";
                        var meaning = el.TryGetProperty("englishMeaning", out var mp) && mp.ValueKind == JsonValueKind.String
                            ? mp.GetString() ?? $"Definition for {word}"
                            : $"Definition for {word}";
                        var exType = el.GetProperty("exerciseType").GetString() ?? "EnglishMeaning";
                        var ansMode = el.GetProperty("answerMode").GetString() ?? "Mcq";

                        var isContext = string.Equals(exType, "ContextFill", StringComparison.OrdinalIgnoreCase);
                        var options = string.Equals(ansMode, "Mcq", StringComparison.OrdinalIgnoreCase)
                            ? new[] { word, "routine", "journey", "balance" }
                            : Array.Empty<string>();

                        questions.Add(new
                        {
                            cardId,
                            prompt = isContext
                                ? "Choose or write the English word that best completes the sentence."
                                : meaning,
                            contextSentence = isContext
                                ? $"At the {cefr} level, learners often use ____ in everyday conversations ({meaning})."
                                : (string?)null,
                            options,
                            correctAnswer = word,
                            explanation = $"'{word}' means: {meaning}"
                        });
                    }
                }
                catch (JsonException)
                {
                    // Fall through with empty list
                }
            }

            return new { questions };
        }

        if (lower.Contains("speaking_dialogue_final", StringComparison.Ordinal))
        {
            var turnsCompleted = DetectInt(promptText, @"turns_completed\s*[:=]\s*(\d+)", 1, 6, 1);
            var tips = Enumerable.Range(1, turnsCompleted)
                .Select(i => new
                {
                    turnIndex = i,
                    tip = i == 1
                        ? "Expand your opening response with a concrete personal example."
                        : $"In turn {i}, connect your idea using a clear linking expression."
                })
                .ToArray();

            return new
            {
                scores = new
                {
                    interactiveCommunication = 4.0,
                    grammarAndVocabulary = 4.0,
                    pronunciation = 3.5,
                    coherence = 4.0,
                    globalAchievement = 4.0
                },
                estimatedCefr = cefr,
                overallFeedback = $"Good {cefr} interactive communication on {topic} with relevant and clear responses.",
                perTurnTips = tips,
                improvementChecklist = new[]
                {
                    "Use varied linking phrases to connect ideas smoothly.",
                    "Maintain consistent verb tense across multi-turn answers."
                }
            };
        }

        if (lower.Contains("speaking_dialogue_start", StringComparison.Ordinal))
        {
            var examinerQuestion = cefr switch
            {
                "A1" => $"Hello! Let's talk about {topic}. What do you like to do in your free time?",
                "A2" => $"Hi there! Today we are discussing {topic}. Can you tell me about a recent experience with it?",
                "B1" => $"Welcome! Let's discuss {topic}. What do you enjoy most about this topic, and why?",
                "B2" => $"Good to speak with you. Regarding {topic}, what key benefits and challenges do you notice today?",
                "C1" => $"Let's examine {topic} in depth. How have evolving cultural or technological trends shaped this area?",
                _ => $"Let's talk about {topic}. Can you share your thoughts on this topic?"
            };

            return new { examinerQuestion };
        }

        if (lower.Contains("speaking_dialogue_turn", StringComparison.Ordinal))
        {
            var nextTurn = DetectInt(promptText, @"next_turn\s*[:=]\s*(\d+)", 2, 6, 2);
            return new
            {
                briefAcknowledgment = "Thank you, that is a clear and helpful point.",
                nextQuestion = $"For question {nextTurn} at level {cefr}, could you give a specific example related to {topic}?"
            };
        }

        if (lower.Contains("speaking_monologue", StringComparison.Ordinal))
        {
            return new
            {
                scores = new
                {
                    grammarAndVocabulary = 4.0,
                    pronunciation = 4.0,
                    discourseCoherence = 3.5,
                    taskCompletion = 4.5,
                    overallBand = 4.0
                },
                estimatedCefr = cefr,
                feedback = $"Your {cefr} monologue addressed the prompt clearly and stayed focused on the topic.",
                improvementNotes = new[]
                {
                    "Add more topic-specific collocations to enrich your vocabulary.",
                    "Use clear signposting between your main points."
                }
            };
        }

        if (lower.Contains("writing_eval", StringComparison.Ordinal))
        {
            return new
            {
                scores = new
                {
                    content = 4,
                    communicativeAchievement = 4,
                    organisation = 4,
                    language = 4,
                    total = 16
                },
                overallFeedback = $"Well-structured {cefr} response addressing the task clearly.",
                corrections = new[]
                {
                    new
                    {
                        original = "I am very interesting in this topic",
                        suggestion = "I am very interested in this topic",
                        reason = "Use the '-ed' adjective 'interested' to describe a person's feeling."
                    }
                },
                improvementTips = new[]
                {
                    "Use clear paragraph breaks to separate your main ideas.",
                    "Include one concrete example to support your key point."
                }
            };
        }

        if (lower.Contains("writing_prompt", StringComparison.Ordinal))
        {
            var requestedTaskType = DetectTaskType(promptText);
            var (taskType, minWords, maxWords) = cefr switch
            {
                "A1" => (requestedTaskType ?? "GuidedEmail", 15, 40),
                "A2" => (requestedTaskType ?? "Email",
                    string.Equals(requestedTaskType, "Story", StringComparison.OrdinalIgnoreCase) ? 35 : 25,
                    string.Equals(requestedTaskType, "Story", StringComparison.OrdinalIgnoreCase) ? 80 : 60),
                "B1" => (requestedTaskType ?? "Article", 80, 140),
                "B2" => (requestedTaskType ?? "Essay", 140, 240),
                "C1" => (requestedTaskType ?? "Essay", 220, 320),
                _ => (requestedTaskType ?? "Email", 25, 60)
            };

            return new
            {
                taskType,
                promptText = $"Write a {cefr} {taskType} about {topic}. Include clear details and check your grammar.",
                minWords,
                maxWords,
                checklistHints = new[]
                {
                    "Address every part of the prompt clearly.",
                    $"Aim for {minWords}-{maxWords} words suited to level {cefr}.",
                    "Review verb tenses, spelling, and punctuation before submitting."
                }
            };
        }

        if (lower.Contains("reading_review", StringComparison.Ordinal))
        {
            return new
            {
                overallFeedback = $"Solid {cefr} reading performance. Review the per-question explanations below.",
                perQuestionFeedback = Array.Empty<object>()
            };
        }

        if (lower.Contains("syllabus_outline", StringComparison.Ordinal))
        {
            var count = DetectInt(promptText, @"questionCount\s*[:=]\s*(\d+)", 1, 20, 3);
            var questions = BuildSyllabusOutlineQuestions(cefr, topic, count);
            return new { questions };
        }

        if (lower.Contains("listening", StringComparison.Ordinal))
        {
            var count = DetectInt(promptText, @"questionCount\s*[:=]\s*(\d+)", 1, 25, 2);
            var questions = BuildListeningQuestions(cefr, count);
            return new
            {
                title = $"{cefr} Everyday Listening: {topic}",
                transcript =
                    "Speaker A: Good morning! Are you taking the nine o clock train to the city center? " +
                    "Speaker B: Yes, I have a meeting near the central library at ten, and afterwards I will visit the new bookshop. " +
                    "Speaker A: Great, let us buy tickets at the machine before platform two gets busy. Remember to bring your student card for the discount.",
                questions
            };
        }

        if (lower.Contains("reading", StringComparison.Ordinal))
        {
            var subMode = DetectReadingSubMode(promptText);
            var count = DetectInt(promptText, @"questionCount\s*[:=]\s*(\d+)", 1, 30, 2);
            var (passage, questions) = BuildReadingPayload(cefr, subMode, topic, count);
            return new
            {
                title = $"{cefr} {subMode} Practice: {topic}",
                passage,
                questions
            };
        }

        return new
        {
            ok = true,
            status = "connected",
            cefr,
            message = "Mock AI chat completion succeeded."
        };
    }

    private static object[] BuildSyllabusOutlineQuestions(string cefr, string topic, int count)
    {
        var templates = new object[]
        {
            new
            {
                skill = "Reading",
                type = "Mcq",
                prompt = $"[{cefr}] Based on '{topic}', which phrase best completes a polite request?",
                passage = $"[{cefr} Outline Study - {topic}] Effective communication requires choosing polite and contextually accurate expressions.",
                audioScript = (string?)null,
                options = new[] { "Could you please send the schedule?", "Send schedule now.", "Why you no send?" },
                correctAnswer = "Could you please send the schedule?",
                explanation = "'Could you please...' is a polite modal request."
            },
            new
            {
                skill = "Reading",
                type = "OpenCloze",
                prompt = $"[{cefr}] Complete the sentence about '{topic}': We look forward ___ collaborating with your team.",
                passage = $"[{cefr} Outline Study - {topic}] Notice fixed prepositions following common workplace verbs and phrases.",
                audioScript = (string?)null,
                options = Array.Empty<string>(),
                correctAnswer = "to",
                explanation = "'Look forward to' uses the preposition 'to'."
            },
            new
            {
                skill = "Listening",
                type = "Mcq",
                prompt = $"[{cefr}] According to the briefing on '{topic}', what is the main recommendation?",
                passage = (string?)null,
                audioScript = $"Briefing on {topic}: Team members should review shared milestones every Monday morning to stay aligned.",
                options = new[] { "Review shared milestones every Monday", "Cancel weekly team meetings", "Avoid written updates" },
                correctAnswer = "Review shared milestones every Monday",
                explanation = "The speaker recommends reviewing shared milestones every Monday morning."
            },
            new
            {
                skill = "Writing",
                type = "WritingPrompt",
                prompt = $"[{cefr}] Write a short structured response about '{topic}' explaining two key benefits.",
                passage = (string?)null,
                audioScript = (string?)null,
                options = Array.Empty<string>(),
                correctAnswer = string.Empty,
                explanation = "Assessed on content, organization, and language accuracy."
            },
            new
            {
                skill = "Speaking",
                type = "SpeakingPrompt",
                prompt = $"[{cefr}] Describe your perspective on '{topic}' and give one practical example.",
                passage = (string?)null,
                audioScript = (string?)null,
                options = Array.Empty<string>(),
                correctAnswer = string.Empty,
                explanation = "Assessed on fluency, vocabulary, and coherence."
            }
        };

        return RepeatItems(templates, count);
    }

    private static object[] BuildListeningQuestions(string cefr, int count)
    {
        var templates = new[]
        {
            new
            {
                type = "Mcq",
                prompt = $"[{cefr}] Where is Speaker B going for a meeting?",
                options = new[] { "Near the central library", "At the train museum", "Inside the airport" },
                correctAnswer = "Near the central library",
                explanation = "Speaker B explicitly mentions having a meeting near the central library at ten."
            },
            new
            {
                type = "GapFill",
                prompt = $"[{cefr}] They plan to buy tickets at the ___ before going to platform two.",
                options = Array.Empty<string>(),
                correctAnswer = "machine",
                explanation = "Speaker A suggests buying tickets at the machine."
            },
            new
            {
                type = "Mcq",
                prompt = $"[{cefr}] What time does the train leave?",
                options = new[] { "Nine o'clock", "Ten o'clock", "Eight o'clock" },
                correctAnswer = "Nine o'clock",
                explanation = "Speaker A asks about taking the nine o'clock train."
            },
            new
            {
                type = "GapFill",
                prompt = $"[{cefr}] Speaker B will visit the new ___ after the meeting.",
                options = Array.Empty<string>(),
                correctAnswer = "bookshop",
                explanation = "Speaker B says they will visit the new bookshop afterwards."
            },
            new
            {
                type = "Mcq",
                prompt = $"[{cefr}] Why should they bring a student card?",
                options = new[] { "To get a discount", "To enter the library", "To open the locker" },
                correctAnswer = "To get a discount",
                explanation = "Speaker A reminds Speaker B to bring their student card for the discount."
            }
        };

        var result = new object[count];
        for (var i = 0; i < count; i++)
        {
            var baseItem = templates[i % templates.Length];
            result[i] = i < templates.Length
                ? baseItem
                : new
                {
                    baseItem.type,
                    prompt = $"Q{i + 1}: {baseItem.prompt}",
                    baseItem.options,
                    baseItem.correctAnswer,
                    baseItem.explanation
                };
        }

        return result;
    }

    private static (string Passage, object[] Questions) BuildReadingPayload(
        string cefr,
        string subMode,
        string topic,
        int count)
    {
        if (string.Equals(subMode, "Vocabulary", StringComparison.Ordinal))
        {
            var passage =
                $"[{cefr} Vocabulary - {topic}] The neighborhood learning center provides accessible resources for learners. " +
                "Students frequently collaborate on projects, expand their vocabulary through context, and borrow graded books to reinforce daily reading habits.";

            var templates = new[]
            {
                new
                {
                    type = "Mcq",
                    prompt = "Which word best means 'work together with others' in the passage?",
                    options = new[] { "collaborate", "postpone", "ignore" },
                    acceptedAnswers = new[] { "collaborate" },
                    correctAnswer = "collaborate",
                    explanation = "'Collaborate' means to work jointly with others on an activity or project."
                },
                new
                {
                    type = "Mcq",
                    prompt = "Students borrow graded books to ___ their daily reading habits.",
                    options = new[] { "reinforce", "abandon", "interrupt" },
                    acceptedAnswers = new[] { "reinforce" },
                    correctAnswer = "reinforce",
                    explanation = "'Reinforce' means to strengthen an existing habit or skill."
                },
                new
                {
                    type = "OpenCloze",
                    prompt = "The learning center provides accessible ___ for learners.",
                    options = Array.Empty<string>(),
                    acceptedAnswers = new[] { "resources" },
                    correctAnswer = "resources",
                    explanation = "The first sentence refers to 'accessible resources'."
                }
            };

            return (passage, RepeatItems(templates, count));
        }

        if (string.Equals(subMode, "SentenceStructure", StringComparison.Ordinal))
        {
            var passage =
                $"[{cefr} Sentence Structure - {topic}] Although the community library is small, it offers quiet rooms where students can focus. " +
                "If learners practice consistently every morning, they notice steady progress within a few weeks.";

            var templates = new[]
            {
                new
                {
                    type = "OpenCloze",
                    prompt = "___ the community library is small, it offers quiet rooms for study.",
                    options = Array.Empty<string>(),
                    acceptedAnswers = new[] { "Although", "although" },
                    correctAnswer = "Although",
                    explanation = "'Although' introduces a contrasting subordinate clause."
                },
                new
                {
                    type = "Mcq",
                    prompt = "Choose the grammatically correct clause: 'If learners practice consistently, they ___ steady progress.'",
                    options = new[] { "notice", "noticing", "to notice" },
                    acceptedAnswers = new[] { "notice" },
                    correctAnswer = "notice",
                    explanation = "A zero/first conditional main clause requires the finite verb 'notice'."
                },
                new
                {
                    type = "OpenCloze",
                    prompt = "It offers quiet rooms ___ students can focus on their assignments.",
                    options = Array.Empty<string>(),
                    acceptedAnswers = new[] { "where" },
                    correctAnswer = "where",
                    explanation = "The relative adverb 'where' refers to a place ('quiet rooms')."
                }
            };

            return (passage, RepeatItems(templates, count));
        }

        var compPassage =
            $"[{cefr} Comprehension - {topic}] The neighborhood learning center opens every weekday at eight in the morning. " +
            "Students can borrow graded English books, join conversation clubs, and use quiet study rooms. " +
            "On Saturday mornings, volunteers organize free workshops on everyday communication.";

        var compTemplates = new[]
        {
            new
            {
                type = "Mcq",
                prompt = "What time does the learning center open on weekdays?",
                options = new[] { "8:00 AM", "9:00 AM", "10:00 AM" },
                acceptedAnswers = new[] { "8:00 AM" },
                correctAnswer = "8:00 AM",
                explanation = "The passage states it opens every weekday at eight in the morning."
            },
            new
            {
                type = "OpenCloze",
                prompt = "On Saturday mornings, volunteers organize free ___ on everyday communication.",
                options = Array.Empty<string>(),
                acceptedAnswers = new[] { "workshops" },
                correctAnswer = "workshops",
                explanation = "The final sentence mentions free workshops on everyday communication."
            },
            new
            {
                type = "Mcq",
                prompt = "Which activity is available to students at the center?",
                options = new[] { "Joining conversation clubs", "Buying concert tickets", "Renting bicycles" },
                acceptedAnswers = new[] { "Joining conversation clubs" },
                correctAnswer = "Joining conversation clubs",
                explanation = "Students can borrow books, join conversation clubs, and use study rooms."
            }
        };

        return (compPassage, RepeatItems(compTemplates, count));
    }

    private static object[] RepeatItems<T>(T[] templates, int count) where T : class
    {
        var list = new object[count];
        for (var i = 0; i < count; i++)
        {
            list[i] = templates[i % templates.Length];
        }

        return list;
    }

    private static string DetectCefr(string text)
    {
        var match = CefrRegex().Match(text);
        return match.Success ? match.Groups[1].Value : "A2";
    }

    private static string DetectTopic(string text)
    {
        var match = TopicRegex().Match(text);
        return match.Success ? match.Groups[1].Value.Trim() : "everyday English communication";
    }

    private static string DetectReadingSubMode(string text)
    {
        var match = SubModeRegex().Match(text);
        if (match.Success)
        {
            return match.Groups[1].Value switch
            {
                var s when s.Equals("Vocabulary", StringComparison.OrdinalIgnoreCase) => "Vocabulary",
                var s when s.Equals("SentenceStructure", StringComparison.OrdinalIgnoreCase) => "SentenceStructure",
                _ => "Comprehension"
            };
        }

        return "Comprehension";
    }

    private static string? DetectTaskType(string text)
    {
        var match = TaskTypeRegex().Match(text);
        return match.Success ? match.Groups[1].Value : null;
    }

    private static int DetectInt(string text, string pattern, int min, int max, int fallback)
    {
        var match = Regex.Match(text, pattern, RegexOptions.IgnoreCase);
        if (match.Success && int.TryParse(match.Groups[1].Value, out var value))
        {
            return Math.Clamp(value, min, max);
        }

        return fallback;
    }

    [GeneratedRegex(@"\b(A1|A2|B1|B2|C1)\b")]
    private static partial Regex CefrRegex();

    [GeneratedRegex(@"topic\s*[:=]\s*([^\r\n;]+)", RegexOptions.IgnoreCase)]
    private static partial Regex TopicRegex();

    [GeneratedRegex(@"subMode\s*[:=]\s*(Comprehension|Vocabulary|SentenceStructure)", RegexOptions.IgnoreCase)]
    private static partial Regex SubModeRegex();

    [GeneratedRegex(@"taskType\s*[:=]\s*(GuidedEmail|Story|Email|Article|Essay|Report|Proposal)", RegexOptions.IgnoreCase)]
    private static partial Regex TaskTypeRegex();
}
