#!/usr/bin/env python3
"""
Validate journal.json entries before publishing.
Checks:
- Each entry has tags
- Each entry has a video (iframe embed)
- No duplicate titles across journal.json and markdown files
"""
import json
import re
import sys
from pathlib import Path

JOURNAL_PATH = Path("json/journal.json")
ARTICLE_DIR = Path("article/posts")
ARTICLE_DOCS_DIR = Path("article/docs")

def load_journal():
    with open(JOURNAL_PATH) as f:
        return json.load(f)

def extract_frontmatter_tags(filepath):
    """Extract tags from markdown frontmatter."""
    try:
        with open(filepath) as f:
            content = f.read()
        match = re.match(r'^---\n(.*?)\n---', content, re.DOTALL)
        if match:
            fm = match.group(1)
            tags_match = re.search(r'tags:\s*(\[.*?\])', fm, re.DOTALL)
            if tags_match:
                tags_str = tags_match.group(1)
                return re.findall(r'"([^"]+)"', tags_str)
    except Exception:
        pass
    return []

def check_duplicate_titles(journal_data):
    """Check for duplicate titles in journal.json and markdown files."""
    all_titles = {}
    duplicates = []

    # Check journal.json
    for day in journal_data:
        for entry in day['entries']:
            title = entry.get('title', '').strip()
            if title:
                key = title.lower()
                if key in all_titles:
                    duplicates.append({
                        'title': title,
                        'locations': [all_titles[key], f"journal.json ({day['date']})"]
                    })
                else:
                    all_titles[key] = f"journal.json ({day['date']})"

    # Check markdown files
    for md_file in list(ARTICLE_DIR.glob("*.md")) + list(ARTICLE_DOCS_DIR.glob("*.md")):
        try:
            with open(md_file) as f:
                content = f.read()
            match = re.match(r'^---\n(.*?)\n---', content, re.DOTALL)
            if match:
                fm = match.group(1)
                title_match = re.search(r'title:\s*"([^"]+)"', fm)
                if title_match:
                    title = title_match.group(1).strip()
                    key = title.lower()
                    if key in all_titles:
                        duplicates.append({
                            'title': title,
                            'locations': [all_titles[key], str(md_file)]
                        })
                    else:
                        all_titles[key] = str(md_file)
        except Exception:
            pass

    return duplicates

def validate_entries(journal_data):
    """Validate each entry has tags and video."""
    errors = []
    warnings = []

    for day_idx, day in enumerate(journal_data):
        for entry_idx, entry in enumerate(day['entries']):
            title = entry.get('title', '').strip()
            loc = f"{day['date']} entry {entry_idx}"

            # Check tags
            tags = entry.get('tags', [])
            if not tags:
                # Check markdown file for tags
                if 'file' in entry:
                    md_tags = extract_frontmatter_tags(entry['file'])
                    if md_tags:
                        continue  # Tags exist in frontmatter
                errors.append(f"{loc}: Missing tags - '{title}'")

            # Check video (iframe embed)
            content = entry.get('content', '')
            if 'iframe' not in content:
                warnings.append(f"{loc}: Missing video embed - '{title}'")

    return errors, warnings

def main():
    print("Validating journal.json...")
    journal = load_journal()

    # Check duplicates
    duplicates = check_duplicate_titles(journal)
    if duplicates:
        print("\n❌ DUPLICATE TITLES FOUND:")
        for dup in duplicates:
            print(f"  Title: {dup['title']}")
            for loc in dup['locations']:
                print(f"    - {loc}")
        print()
    else:
        print("✅ No duplicate titles found")

    # Validate entries
    errors, warnings = validate_entries(journal)

    if errors:
        print(f"\n❌ ERRORS ({len(errors)}):")
        for err in errors:
            print(f"  {err}")
    else:
        print("✅ All entries have tags")

    if warnings:
        print(f"\n⚠️  WARNINGS ({len(warnings)}):")
        for warn in warnings:
            print(f"  {warn}")
    else:
        print("✅ All entries have video embeds")

    # Summary
    total_entries = sum(len(d['entries']) for d in journal)
    entries_with_tags = sum(1 for d in journal for e in d['entries'] if e.get('tags'))
    entries_with_video = sum(1 for d in journal for e in d['entries'] if 'iframe' in e.get('content', ''))
    
    print(f"\n📊 SUMMARY:")
    print(f"  Total entries: {total_entries}")
    print(f"  With tags: {entries_with_tags} ({entries_with_tags/total_entries*100:.0f}%)")
    print(f"  With video: {entries_with_video} ({entries_with_video/total_entries*100:.0f}%)")

    # Exit with error code if errors found
    if errors or duplicates:
        sys.exit(1)
    sys.exit(0)

if __name__ == "__main__":
    main()