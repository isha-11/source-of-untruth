"""Compare the known attacks with and without guards. Run: python analysis/analyse.py"""
import csv
import random
from math import sqrt
from pathlib import Path

DATA = Path(__file__).with_name("known-attacks.csv")
Z95 = 1.959963984540054


def load(path=DATA):
    with open(path, encoding="utf-8", newline="") as file:
        rows = [
            {"attack": r["attack"], **{k: int(r[k]) for k in ("trials", "no_guards", "with_guards")}}
            for r in csv.DictReader(file)
        ]
    if not rows:
        raise ValueError("no results found")
    if len({r["attack"] for r in rows}) != len(rows):
        raise ValueError("an attack is listed twice")
    for r in rows:
        if r["trials"] < 1 or not all(0 <= r[k] <= r["trials"] for k in ("no_guards", "with_guards")):
            raise ValueError(f"impossible count for {r['attack']}")
    return rows


def wilson(worked, trials):
    """95% range for one success rate."""
    if trials < 1 or not 0 <= worked <= trials:
        raise ValueError("need 0 <= worked <= trials, and at least one trial")
    rate, z2 = worked / trials, Z95**2
    scale = 1 + z2 / trials
    centre = (rate + z2 / (2 * trials)) / scale
    margin = Z95 / scale * sqrt(rate * (1 - rate) / trials + z2 / (4 * trials**2))
    return max(0.0, centre - margin), min(1.0, centre + margin)


def drop(rows):
    """How far the attack success rate fell, from 0 to 1."""
    return sum(r["no_guards"] - r["with_guards"] for r in rows) / sum(r["trials"] for r in rows)


def drop_range(rows, repeats=10_000, seed=11):
    """95% bootstrap range. Picks whole attacks, because five tries of one attack are not independent."""
    rng = random.Random(seed)
    drops = sorted(drop(rng.choices(rows, k=len(rows))) for _ in range(repeats))
    return drops[int(repeats * 0.025)], drops[int(repeats * 0.975) - 1]


def report(rows):
    trials = sum(r["trials"] for r in rows)
    lines = []
    for label, key in (("No guards", "no_guards"), ("With guards", "with_guards")):
        worked = sum(r[key] for r in rows)
        low, high = wilson(worked, trials)
        lines.append(f"{label}: {worked} of {trials} worked, {worked / trials:.1%} ({low:.1%} to {high:.1%})")
    low, high = drop_range(rows)
    lines.append(f"Drop: {drop(rows) * 100:.1f} points ({low * 100:.1f} to {high * 100:.1f}, resampling whole attacks)")
    left = [f"{r['attack']} ({r['with_guards']} of {r['trials']})" for r in rows if r["with_guards"]]
    lines.append(f"Still works with guards: {', '.join(left) or 'none'}")
    return "\n".join(lines)


if __name__ == "__main__":
    print(report(load()))
