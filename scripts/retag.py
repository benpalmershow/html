#!/usr/bin/env python3
"""Bulk-retag journal posts.

Rewrites the `tags: [...]` frontmatter line in article/posts/*.md using a
consolidation map, then dedupes. Run `npm run generate:content` afterwards.

Usage:
    python3 scripts/retag.py --dry-run   # report changes only
    python3 scripts/retag.py             # apply
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

# mirrors SOURCE_DIRS in scripts/build-article-index.js (article/draft excluded)
POSTS_DIRS = [
    Path(__file__).resolve().parent.parent / "article",
    Path(__file__).resolve().parent.parent / "article" / "posts",
    Path(__file__).resolve().parent.parent / "article" / "docs",
    Path(__file__).resolve().parent.parent / "article" / "archive" / "posts",
]

# old tag -> canonical tag (applied to every post)
RETAG = {
    # spelling / case / format variants
    "book": "books", "taxes": "tax", "nvda": "nvidia",
    "softpower": "soft-power", "hardpower": "hard-power",
    "natue": "nature", "census": "css", "design": "css", "web": "css",
    "irs": "tax",
    # meta / format merges
    "critique": "media-critique", "media-ethics": "media-critique",
    "propaganda": "media-critique", "journalism": "media",
    "livestream": "opera", "obituary": "music", "american-pie": "music",
    "christmas": "music", "cocktails": "food", "dynasty": "family",
    "analysis": "crime", "urban": "crime", "nostalgia": "film",
    "creativity": "culture",
    # economics / finance
    "economics": "economy", "history": "economy", "growth": "gdp",
    "retail": "markets", "stocks": "markets",
    "consumer-confidence": "sentiment", "income": "wealth", "report": "wealth",
    "rates": "housing", "mortgage": "housing", "case-shiller": "housing",
    "yields": "term-premia", "demand": "energy", "gasoline": "oil",
    "diesel": "energy", "settlement": "energy", "budget": "fiscal",
    "spending": "public-spending", "business": "corporate",
    "private-equity": "venture", "employment": "labor",
    "workplace": "labor", "commerce": "labor", "fred": "indicators",
    "efficiency": "gig-economy", "funding": "usaid",
    "benefits": "public-benefits", "cost-of-living": "education",
    # health / benefits / family
    "aca": "obamacare", "medical": "healthcare", "health": "healthcare",
    "database": "healthcare", "weight-loss": "glp1",
    "special-k": "ketamine", "party-drugs": "ketamine",
    "presence": "parenting", "mindfulness": "parenting",
    "smartphone": "digital-life", "demographics": "digital-life",
    "tiktok": "social-media", "instagram": "social-media",
    "meta": "social-media", "youtube": "video",
    "personality": "psychology",
    # politics / legal / government
    "altruism": "politics", "states": "freedom",
    "campaign-finance": "politics", "oversight": "government",
    "inspector-general": "government", "ethics": "legal",
    "jurisdiction": "legal", "lawsuit": "litigation", "courts": "legal",
    "justice": "legal", "antitrust": "legal", "maritime": "legal",
    "detention": "human-rights", "capital-punishment": "death-penalty",
    "execution": "death-penalty", "excessive-fines": "eighth-amendment",
    "guns": "second-amendment", "assault-weapons": "second-amendment",
    "tort-reform": "litigation", "stay": "scotus", "washington": "legal",
    "cbp": "immigration", "deportations": "immigration",
    "border": "immigration", "border-security": "drug-smuggling",
    "cocaine": "drug-smuggling",
    # military / geopolitics
    "kinetic-strike": "hard-power", "posture-statement": "hard-power",
    "southcom": "military", "conditions": "military", "navy": "military",
    "narrative": "space", "us-foreign-policy": "foreign-policy",
    "state-department": "foreign-policy",
    "international-relations": "geopolitics",
    # tech / science / climate
    "platform": "technology", "agtech": "precision-agriculture",
    "microfluidics": "3d-printing",
    "manufacturing-as-a-service": "manufacturing",
    "digital-thread": "manufacturing", "mathematics": "science",
    "physics": "science", "nobel": "science", "astronomy": "space",
    "venus": "space", "roman-space-telescope": "space",
    "weather": "climate", "climate-change": "climate",
    "waste-management": "recycling", "waste-to-energy": "recycling",
    "anaerobic": "recycling", "datacenters": "wave-energy",
    "religion": "philosophy", "testimony": "clancy-trial",
    "forensics": "clancy-trial",
    # automotive / aviation / misc
    "kei": "cars", "scion": "toyota", "cybercab": "robotaxi",
    "autonomous-vehicles": "robotaxi", "flights": "aviation",
    "ground-stop": "aviation", "electric": "motorcycle", "nfl": "sports",
    "college": "colleges", "campus": "colleges", "rankings": "colleges",
    "student-reviews": "colleges", "party-schools": "colleges",
    "eeo-1": "eeoc", "reporting": "labor",
    "lombard-loan": "lombard-credit", "federal-reserve": "fed",
    "sb-9": "california", "chapter-62f": "massachusetts",
    "towns": "massachusetts", "ems": "micromobility",
    "scooters": "micromobility", "injuries": "safety",
    "public-safety": "safety", "munition": "military",
    "munitions": "military",
}

# per-file overrides: filename -> {old tag: new tag}
FILE_OVERRIDES = {
    # French national debt, not US
    "2026-10-07-quoi-quil-en-coute.md": {"debt": "national-debt"},
    # student debt -> covered by education
    "2026-10-12-college-scorecard.md": {"debt": "education"},
    # household debt data point -> indicators
    "2026-11-10-november-data-update.md": {"debt": "indicators"},
}

# tags to drop entirely (meaningless/stray)
DELETE = {"x", "$shaz"}

TAGS_RE = re.compile(r"^(tags:\s*)\[(.*)\]\s*$")


def retag(tags, overrides):
    out = []
    for t in tags:
        t = str(t).strip().lower()
        if t in DELETE:
            continue
        new = overrides.get(t, RETAG.get(t, t))
        if new not in out:
            out.append(new)
    return out


def main():
    dry = "--dry-run" in sys.argv
    changed_files = 0
    tag_moves = {}
    files = sorted(p for d in POSTS_DIRS if d.is_dir() for p in d.glob("*.md"))
    for path in files:
        text = path.read_text(encoding="utf-8")
        lines = text.split("\n")
        for i, line in enumerate(lines):
            m = TAGS_RE.match(line)
            if not m:
                continue
            try:
                tags = json.loads("[" + m.group(2) + "]")
            except json.JSONDecodeError:
                print(f"!! cannot parse tags in {path.name}: {line}")
                continue
            old_norm = [str(t).strip().lower() for t in tags]
            new_tags = retag(tags, FILE_OVERRIDES.get(path.name, {}))
            if new_tags != old_norm:
                for t, n in (Counter(old_norm) - Counter(new_tags)).items():
                    tag_moves[f"-{t}"] = tag_moves.get(f"-{t}", 0) + n
                for t, n in (Counter(new_tags) - Counter(old_norm)).items():
                    tag_moves[f"+{t}"] = tag_moves.get(f"+{t}", 0) + n
                changed_files += 1
                if not dry:
                    lines[i] = m.group(1) + json.dumps(new_tags)
            break
        else:
            continue
        if not dry:
            path.write_text("\n".join(lines), encoding="utf-8")
    print(f"{'DRY RUN: ' if dry else ''}{changed_files} files changed")
    for k in sorted(tag_moves):
        print(f"  {k}: {tag_moves[k]}")


if __name__ == "__main__":
    main()
