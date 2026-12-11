using EnglishAi.Application.DTOs;
using EnglishAi.Domain.Enums;

namespace EnglishAi.Application.Services;

public static class SuggestedDurationCalculator
{
    public const int MinMinutes = 5;
    public const int MaxMinutes = 240;

    public static decimal GetRatePerItem(Skill skill, CefrLevel cefr) => skill switch
    {
        Skill.Reading => cefr switch
        {
            CefrLevel.A1 => 1.0m,
            CefrLevel.A2 => 1.25m,
            CefrLevel.B1 => 1.5m,
            CefrLevel.B2 => 1.75m,
            CefrLevel.C1 => 2.0m,
            _ => 1.5m
        },
        Skill.Listening => cefr switch
        {
            CefrLevel.A1 => 1.2m,
            CefrLevel.A2 => 1.5m,
            CefrLevel.B1 => 1.75m,
            CefrLevel.B2 => 2.0m,
            CefrLevel.C1 => 2.25m,
            _ => 1.5m
        },
        Skill.Writing => cefr switch
        {
            CefrLevel.A1 => 10m,
            CefrLevel.A2 => 15m,
            CefrLevel.B1 => 22m,
            CefrLevel.B2 => 35m,
            CefrLevel.C1 => 45m,
            _ => 15m
        },
        Skill.Speaking => cefr switch
        {
            CefrLevel.A1 => 6m,
            CefrLevel.A2 => 8m,
            CefrLevel.B1 => 10m,
            CefrLevel.B2 => 12m,
            CefrLevel.C1 => 15m,
            _ => 8m
        },
        _ => 1.5m
    };

    public static SuggestedDurationResponse Calculate(
        CefrLevel cefrLevel,
        IEnumerable<Skill> skills,
        IReadOnlyDictionary<string, int>? questionCountBySkill)
    {
        var distinctSkills = skills.Distinct().ToList();
        var breakdown = new Dictionary<string, int>(StringComparer.Ordinal);
        decimal rawTotal = 0m;

        foreach (var skill in distinctSkills)
        {
            var count = LookupCount(skill, questionCountBySkill);
            var rawSkillMinutes = count * GetRatePerItem(skill, cefrLevel);
            rawTotal += rawSkillMinutes;
            breakdown[skill.ToString()] = (int)Math.Ceiling(rawSkillMinutes);
        }

        var suggestedMinutes = Math.Clamp((int)Math.Ceiling(rawTotal), MinMinutes, MaxMinutes);
        return new SuggestedDurationResponse(suggestedMinutes, breakdown);
    }

    public static int LookupCount(Skill skill, IReadOnlyDictionary<string, int>? counts)
    {
        if (counts is null || counts.Count == 0)
        {
            return 0;
        }

        var key = skill.ToString();
        if (counts.TryGetValue(key, out var exact))
        {
            return Math.Max(0, exact);
        }

        foreach (var kvp in counts)
        {
            if (string.Equals(kvp.Key, key, StringComparison.OrdinalIgnoreCase))
            {
                return Math.Max(0, kvp.Value);
            }
        }

        return 0;
    }
}
