using System;
using System.Collections.Generic;

namespace Reportman.Reporting
{
    /// <summary>
    /// How much the model of an Agent reasons: the rules every client of Reportman AI follows (the web, Delphi and
    /// Lazarus designers have the same ones). The codes are the ones the API takes; <see cref="None"/> is without reasoning.
    /// </summary>
    public static class ReasoningLevels
    {
        /// <summary>The code of answering without reasoning.</summary>
        public const string None = "none";

        /// <summary>All of them, from less to more.</summary>
        public static readonly IReadOnlyList<string> All = new[] { None, "minimal", "low", "medium", "high", "xhigh", "max" };

        /// <summary>The ones of a model that is only turned on or off, and of an Agent that does not say its levels.</summary>
        public static readonly IReadOnlyList<string> OnOff = new[] { None, "medium" };

        /// <summary>The place of a level in <see cref="All"/>; -1 when there is none like it.</summary>
        /// <param name="level">The code of the level.</param>
        public static int Rank(string level)
        {
            for (int i = 0; i < All.Count; i++)
                if (string.Equals(All[i], (level ?? "").Trim(), StringComparison.OrdinalIgnoreCase))
                    return i;
            return -1;
        }

        /// <summary>The levels an Agent said, the known ones once each and from less to more; <see cref="OnOff"/> when it said none.</summary>
        /// <param name="said">The levels as the API gives them; null for an Agent that does not say them.</param>
        public static IReadOnlyList<string> Known(IEnumerable<string> said)
        {
            var ranks = new SortedSet<int>();
            if (said != null)
                foreach (string level in said)
                    ranks.Add(Rank(level));
            ranks.Remove(-1);
            if (ranks.Count == 0)
                return OnOff;
            var levels = new List<string>();
            foreach (int rank in ranks)
                levels.Add(All[rank]);
            return levels;
        }

        /// <summary>The level asked for if the model takes it, else the closest one above it, else its highest one.</summary>
        /// <param name="asked">The level asked for; an unknown one counts as medium.</param>
        /// <param name="levels">The levels of the model (<see cref="Known"/>).</param>
        public static string Closest(string asked, IReadOnlyList<string> levels)
        {
            int rank = Rank(asked);
            if (rank < 0)
                rank = Rank("medium");
            foreach (string level in levels)
                if (Rank(level) >= rank)
                    return level;
            return levels[levels.Count - 1];
        }

        /// <summary>The level of who had Fast (the lowest one) or Reasoning (the model's own, never without reasoning if it has another).</summary>
        /// <param name="reasoning">True for Reasoning.</param>
        /// <param name="levels">The levels of the model (<see cref="Known"/>).</param>
        /// <param name="defaultLevel">The one the model uses by itself, when the Agent says it.</param>
        public static string ForMode(bool reasoning, IReadOnlyList<string> levels, string defaultLevel)
        {
            if (!reasoning)
                return levels[0];
            int said = Rank(defaultLevel);
            string own = Closest("medium", levels);
            foreach (string level in levels)
                if (Rank(level) == said)
                    own = level;
            return own != None ? own : Closest("low", levels);
        }

        /// <summary>Whether a level counts as Reasoning: all but without reasoning, and the lowest one of a model that cannot stop.</summary>
        /// <param name="level">One of <paramref name="levels"/>.</param>
        /// <param name="levels">The levels of the model (<see cref="Known"/>).</param>
        public static bool IsReasoning(string level, IReadOnlyList<string> levels)
        {
            return level != None && (levels.Count < 2 || levels[0] != level);
        }

        /// <summary>Whether the model can only be turned on or off: its other level is then called «with reasoning».</summary>
        /// <param name="levels">The levels of the model (<see cref="Known"/>).</param>
        public static bool IsOnOff(IReadOnlyList<string> levels)
        {
            return levels.Count == 2 && levels[0] == None && levels[1] == "medium";
        }
    }
}
