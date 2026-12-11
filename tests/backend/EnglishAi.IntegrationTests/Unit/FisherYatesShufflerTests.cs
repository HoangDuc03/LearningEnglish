using EnglishAi.Application.Services;
using EnglishAi.Domain.Enums;
using FluentAssertions;
using Xunit;

namespace EnglishAi.IntegrationTests.Unit;

public sealed class FisherYatesShufflerTests
{
    [Fact]
    public void ShuffleMcqOptions_PreservesCorrectOptionMappingAcrossSeeds()
    {
        var originalOptions = new[] { "Correct Answer", "Distractor B", "Distractor C", "Distractor D" };
        const int originalIndex = 0;
        var seenIndices = new HashSet<int>();

        for (var seed = 1; seed <= 50; seed++)
        {
            var (shuffled, newIndex) = FisherYatesShuffler.ShuffleMcqOptions(originalOptions, originalIndex, seed);
            shuffled.Should().BeEquivalentTo(originalOptions);
            shuffled[newIndex].Should().Be(originalOptions[originalIndex]);
            seenIndices.Add(newIndex);
        }

        seenIndices.Count.Should().BeGreaterThan(1);
    }

    [Fact]
    public void ShuffleWithinSectionsPreservingAudioGroups_KeepsCanonicalSectionsAndContiguousAudioGroups()
    {
        var items = new[]
        {
            new Item(Skill.Speaking, "S1", null),
            new Item(Skill.Listening, "L-G1-A", "grp1"),
            new Item(Skill.Reading, "R1", null),
            new Item(Skill.Listening, "L-Standalone", null),
            new Item(Skill.Listening, "L-G1-B", "grp1"),
            new Item(Skill.Writing, "W1", null),
            new Item(Skill.Reading, "R2", null),
            new Item(Skill.Reading, "R3", null)
        };

        for (var seed = 1; seed <= 20; seed++)
        {
            var shuffled = FisherYatesShuffler.ShuffleWithinSectionsPreservingAudioGroups(
                items,
                x => x.Skill,
                x => x.AudioGroupId,
                shuffleQuestions: true,
                seed: seed);

            shuffled.Should().HaveCount(items.Length);

            // Section order: Listening -> Reading -> Writing -> Speaking
            var skills = shuffled.Select(x => x.Skill).ToList();
            skills.Take(3).Should().OnlyContain(s => s == Skill.Listening);
            skills.Skip(3).Take(3).Should().OnlyContain(s => s == Skill.Reading);
            skills[6].Should().Be(Skill.Writing);
            skills[7].Should().Be(Skill.Speaking);

            // Audio group 'grp1' must remain contiguous in original relative order
            var idxA = shuffled.ToList().FindIndex(x => x.Id == "L-G1-A");
            var idxB = shuffled.ToList().FindIndex(x => x.Id == "L-G1-B");
            idxB.Should().Be(idxA + 1);
        }
    }

    private sealed record Item(Skill Skill, string Id, string? AudioGroupId);
}
