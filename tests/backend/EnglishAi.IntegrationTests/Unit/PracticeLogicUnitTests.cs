using EnglishAi.Application.Services;
using EnglishAi.Domain.Enums;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class PracticeLogicUnitTests
{
    [Theory]
    [InlineData("", 0)]
    [InlineData("   \t\r\n  ", 0)]
    [InlineData("Hello", 1)]
    [InlineData("Hello   world\nfrom\tEnglishAi.", 4)]
    public void CountWords_HandlesWhitespaceAccurately(string input, int expected)
    {
        WritingPracticeService.CountWords(input).Should().Be(expected);
    }

    [Theory]
    [InlineData(CefrLevel.A1, null, 15)]
    [InlineData(CefrLevel.A2, "Email", 25)]
    [InlineData(CefrLevel.A2, "Story", 35)]
    [InlineData(CefrLevel.B1, null, 80)]
    [InlineData(CefrLevel.B2, null, 140)]
    [InlineData(CefrLevel.C1, null, 220)]
    public void GetCefrTargets_ReturnsExpectedMinWords(CefrLevel level, string? taskType, int expectedMinWords)
    {
        var (_, minWords, maxWords) = WritingPracticeService.GetCefrTargets(level, taskType);
        minWords.Should().Be(expectedMinWords);
        maxWords.Should().BeGreaterThan(minWords);
    }

    [Theory]
    [InlineData(CefrLevel.A1, 4)]
    [InlineData(CefrLevel.A2, 4)]
    [InlineData(CefrLevel.B1, 5)]
    [InlineData(CefrLevel.B2, 5)]
    [InlineData(CefrLevel.C1, 6)]
    public void DefaultMaxTurnsForCefr_ReturnsExpectedTurnBudget(CefrLevel level, int expectedTurns)
    {
        SpeakingPracticeService.DefaultMaxTurnsForCefr(level).Should().Be(expectedTurns);
    }
}
