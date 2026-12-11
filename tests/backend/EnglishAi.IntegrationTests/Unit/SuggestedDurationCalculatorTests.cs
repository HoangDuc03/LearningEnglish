using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using EnglishAi.Domain.Enums;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class SuggestedDurationCalculatorTests
{
    [Fact]
    public void Calculate_A2FourSkillExample_MatchesSystemDesignFormula43Minutes()
    {
        var result = SuggestedDurationCalculator.Calculate(
            CefrLevel.A2,
            [Skill.Reading, Skill.Listening, Skill.Writing, Skill.Speaking],
            new Dictionary<string, int>
            {
                ["Reading"] = 10,
                ["Listening"] = 5,
                ["Writing"] = 1,
                ["Speaking"] = 1
            });

        result.SuggestedMinutes.Should().Be(43);
        result.Breakdown["Reading"].Should().Be(13);
        result.Breakdown["Listening"].Should().Be(8);
        result.Breakdown["Writing"].Should().Be(15);
        result.Breakdown["Speaking"].Should().Be(8);
    }

    [Fact]
    public void Calculate_ClampsToMinimum5AndMaximum240()
    {
        var minResult = SuggestedDurationCalculator.Calculate(
            CefrLevel.A1,
            [Skill.Reading],
            new Dictionary<string, int> { ["reading"] = 1 });

        minResult.SuggestedMinutes.Should().Be(5);
        minResult.Breakdown["Reading"].Should().Be(1);

        var maxResult = SuggestedDurationCalculator.Calculate(
            CefrLevel.C1,
            [Skill.Reading, Skill.Listening, Skill.Writing, Skill.Speaking],
            new Dictionary<string, int>
            {
                ["Reading"] = 100,
                ["Listening"] = 50,
                ["Writing"] = 4,
                ["Speaking"] = 4
            });

        maxResult.SuggestedMinutes.Should().Be(240);
    }

    [Theory]
    [InlineData(CefrLevel.A1, 1.0, 1.2, 10, 6)]
    [InlineData(CefrLevel.A2, 1.25, 1.5, 15, 8)]
    [InlineData(CefrLevel.B1, 1.5, 1.75, 22, 10)]
    [InlineData(CefrLevel.B2, 1.75, 2.0, 35, 12)]
    [InlineData(CefrLevel.C1, 2.0, 2.25, 45, 15)]
    public void GetRatePerItem_AllCefrLevels_MatchSpecification(
        CefrLevel cefr,
        decimal expectedR,
        decimal expectedL,
        decimal expectedW,
        decimal expectedS)
    {
        SuggestedDurationCalculator.GetRatePerItem(Skill.Reading, cefr).Should().Be(expectedR);
        SuggestedDurationCalculator.GetRatePerItem(Skill.Listening, cefr).Should().Be(expectedL);
        SuggestedDurationCalculator.GetRatePerItem(Skill.Writing, cefr).Should().Be(expectedW);
        SuggestedDurationCalculator.GetRatePerItem(Skill.Speaking, cefr).Should().Be(expectedS);
    }
}
