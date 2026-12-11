using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Services;

public static class FisherYatesShuffler
{
    public static void ShuffleInPlace<T>(IList<T> items, int? seed = null)
    {
        var rng = seed.HasValue ? new Random(seed.Value) : Random.Shared;
        for (var i = items.Count - 1; i > 0; i--)
        {
            var j = rng.Next(0, i + 1);
            (items[i], items[j]) = (items[j], items[i]);
        }
    }

    public static IReadOnlyList<T> ShuffleCopy<T>(IReadOnlyList<T> items, int? seed = null)
    {
        var copy = items.ToList();
        ShuffleInPlace(copy, seed);
        return copy;
    }

    public static (IReadOnlyList<string> Options, int CorrectOptionIndex) ShuffleMcqOptions(
        IReadOnlyList<string> options,
        int correctOptionIndex,
        int? seed = null)
    {
        if (options.Count <= 1)
        {
            return (options.ToArray(), Math.Clamp(correctOptionIndex, 0, Math.Max(0, options.Count - 1)));
        }

        var paired = options
            .Select((opt, idx) => (Option: opt, IsCorrect: idx == correctOptionIndex))
            .ToList();

        ShuffleInPlace(paired, seed);

        var shuffledOptions = paired.Select(p => p.Option).ToArray();
        var newCorrectIndex = paired.FindIndex(p => p.IsCorrect);
        if (newCorrectIndex < 0)
        {
            newCorrectIndex = 0;
        }

        return (shuffledOptions, newCorrectIndex);
    }

    public static IReadOnlyList<T> ShuffleWithinSectionsPreservingAudioGroups<T>(
        IReadOnlyList<T> items,
        Func<T, Skill> getSkill,
        Func<T, string?> getAudioGroupId,
        bool shuffleQuestions,
        int? seed = null)
    {
        var sectionOrder = new[] { Skill.Listening, Skill.Reading, Skill.Writing, Skill.Speaking };
        var result = new List<T>(items.Count);

        foreach (var skill in sectionOrder)
        {
            var sectionItems = items.Where(x => getSkill(x) == skill).ToList();
            if (sectionItems.Count == 0)
            {
                continue;
            }

            if (!shuffleQuestions || sectionItems.Count == 1)
            {
                result.AddRange(sectionItems);
                continue;
            }

            // Group contiguous/matching non-empty AudioGroupId items into atomic blocks
            var blocks = new List<List<T>>();
            var groupIndex = new Dictionary<string, List<T>>(StringComparer.OrdinalIgnoreCase);

            foreach (var item in sectionItems)
            {
                var groupId = getAudioGroupId(item);
                if (!string.IsNullOrWhiteSpace(groupId))
                {
                    var key = groupId.Trim();
                    if (!groupIndex.TryGetValue(key, out var block))
                    {
                        block = new List<T>();
                        groupIndex[key] = block;
                        blocks.Add(block);
                    }
                    block.Add(item);
                }
                else
                {
                    blocks.Add(new List<T> { item });
                }
            }

            if (blocks.Count > 1)
            {
                ShuffleInPlace(blocks, seed.HasValue ? seed.Value + (int)skill : null);
            }

            foreach (var block in blocks)
            {
                result.AddRange(block);
            }
        }

        return result;
    }
}
