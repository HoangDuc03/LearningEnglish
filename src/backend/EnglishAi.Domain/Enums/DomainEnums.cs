namespace EnglishAi.Domain.Enums;

public enum CefrLevel
{
    A1 = 1,
    A2 = 2,
    B1 = 3,
    B2 = 4,
    C1 = 5
}

public enum Skill
{
    Listening,
    Speaking,
    Reading,
    Writing
}

public enum ProviderMode
{
    OpenAiCompatible,
    Anthropic,
    CustomEndpoint,
    Mock
}

/// <summary>
/// Text-to-speech engine used to synthesize listening audio.
/// <see cref="EdgeTts"/> is the default; <see cref="Provider"/> uses the configured AI provider's TTS endpoint.
/// </summary>
public enum TtsEngine
{
    EdgeTts,
    Provider
}

public enum AiTestTarget
{
    All,
    Chat,
    Stt,
    Tts,
    AzureSpeech
}

public enum VocabularyAnswerMode
{
    Mcq,
    Typing,
    Both
}

public enum VocabularyExerciseType
{
    EnglishMeaning,
    ContextFill,
    Both
}

public enum MediaAssetKind
{
    TtsListening,
    SpeakingUpload,
    SpeakingTurn,
    DialogueExaminerTts
}

public enum SyllabusFormat
{
    Json,
    Markdown,
    Csv
}

public enum QuestionSubMode
{
    Comprehension,
    Vocabulary,
    SentenceStructure,
    Dialogue,
    Monologue,
    GuidedWriting,
    Essay
}

public enum ReadingSubMode
{
    Comprehension,
    Vocabulary,
    SentenceStructure
}

public enum QuestionType
{
    Mcq,
    Matching,
    OpenCloze,
    GapFill,
    WritingPrompt,
    SpeakingPrompt
}

public enum ExamMode
{
    Practice,
    FourSkillExam,
    SyllabusExam
}

public enum ExamStatus
{
    Draft,
    InProgress,
    Submitted,
    TimedOut
}

public enum SubmissionReason
{
    Manual,
    Timeout
}

public enum DialogueStatus
{
    InProgress,
    Completed
}
