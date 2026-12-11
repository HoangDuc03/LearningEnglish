namespace EnglishAi.Application.Services;

internal sealed class ExamQuestionSnapshot
{
    public string QuestionType { get; set; } = "Mcq";
    public string Prompt { get; set; } = string.Empty;
    public string? Passage { get; set; }
    public string? Transcript { get; set; }
    public string? SubMode { get; set; }
    public Guid? AudioAssetId { get; set; }
    public int? MaxPlays { get; set; }
    public string? AudioGroupId { get; set; }
    public string? AudioScript { get; set; }
    public IReadOnlyList<string> Options { get; set; } = Array.Empty<string>();
    public IReadOnlyList<string> AcceptedAnswers { get; set; } = Array.Empty<string>();
    public string? CorrectAnswer { get; set; }
    public int? CorrectOptionIndex { get; set; }
    public string? Explanation { get; set; }
    public int? MinWords { get; set; }
    public int? MaxWords { get; set; }
    public int? DialogueTurns { get; set; }
    public IReadOnlyList<string>? ChecklistHints { get; set; }
    public Guid? TopicId { get; set; }
    public string? TopicTitle { get; set; }
}
