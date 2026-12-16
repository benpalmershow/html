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

CATEGORIES = {"economy", "policy", "trade", "society", "dispatches"}
TYPES = {"note", "essay", "data", "curation", "dispatch", "verse"}
DATE_RE = re.compile(r"^\d{2}/\d{2}/\d{2}$")
TIME_RE = re.compile(r"^(\d{1,2}:\d{2} (AM|PM)|\d{1,2}:\d{2})$")
TAG_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
EMOJI_RE = re.compile(r"^[\U0001F1E0-\U0001F1FF\U0001F300-\U0001FAFF\U00002600-\U000027BF]")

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
    """Validate each entry has tags, video, and structure."""
    errors = []
    warnings = []

    for day_idx, day in enumerate(journal_data):
        date = day.get('date', '')
        if not DATE_RE.match(date):
            errors.append(f"day {day_idx}: Invalid date format '{date}' (expected MM/DD/YY)")

        for entry_idx, entry in enumerate(day['entries']):
            title = entry.get('title', '').strip()
            loc = f"{date} entry {entry_idx}"

            # Emoji prefix in title
            if not EMOJI_RE.match(title):
                warnings.append(f"{loc}: Title missing emoji prefix - '{title}'")

            # Tags
            tags = entry.get('tags', [])
            if not tags and 'file' in entry:
                md_tags = extract_frontmatter_tags(entry['file'])
                if md_tags:
                    tags = md_tags
            if not tags:
                errors.append(f"{loc}: Missing tags - '{title}'")
            else:
                if len(tags) > 5:
                    errors.append(f"{loc}: Too many tags ({len(tags)}) - '{title}'")
                for t in tags:
                    if not TAG_RE.match(str(t)):
                        warnings.append(f"{loc}: Invalid tag '{t}' - '{title}'")

            # Category/subcategory/type
            cat = entry.get('category')
            if cat is not None and cat not in CATEGORIES:
                errors.append(f"{loc}: Invalid category '{cat}' - '{title}'")
            typ = entry.get('type')
            if typ is not None and typ not in TYPES:
                errors.append(f"{loc}: Invalid type '{typ}' - '{title}'")

            # Time format
            time = entry.get('time')
            if time is not None and not TIME_RE.match(str(time)):
                warnings.append(f"{loc}: Invalid time '{time}' - '{title}'")

            # File exists / required
            if 'file' in entry:
                if not Path(entry['file']).exists():
                    errors.append(f"{loc}: Missing file '{entry['file']}' - '{title}'")
            else:
                warnings.append(f"{loc}: Entry is not file-backed (missing 'file') - '{title}'")

            # Video embed
            content = entry.get('content', '')
            if 'iframe' not in content and not entry.get('file'):
                warnings.append(f"{loc}: Missing video embed - '{title}'")

            # Em dash check
            blob = (title + ' ' + content)
            if '—' in blob:
                warnings.append(f"{loc}: Em dash found in prose - '{title}'")

            # External link attributes
            for m in re.finditer(r'<a\s+[^>]*href="(https?://[^"]+)"[^>]*>', content):
                tag = m.group(0)
                if "target='_blank'" not in tag and 'target="_blank"' not in tag:
                    warnings.append(f"{loc}: External link missing target=_blank - '{title}'")
                if "rel='noopener noreferrer'" not in tag and 'rel="noopener noreferrer"' not in tag:
                    warnings.append(f"{loc}: External link missing rel=noopener - '{title}'")

            # Previous entry reference for update entries
            # File-backed entries keep their prose in the markdown file, so
            # check that content too or every file-backed update warns.
            ref_content = content
            if 'file' in entry:
                try:
                    ref_content += '\n' + Path(entry['file']).read_text()
                except Exception:
                    pass
            low = title.lower()
            if 'update' in low or 'follow' in low:
                if 'journal.html#' not in ref_content and 'article.html?slug=' not in ref_content:
                    warnings.append(f"{loc}: Update entry missing previous-entry reference - '{title}'")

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
    if errors:
        sys.exit(1)
    sys.exit(0)

if __name__ == "__main__":
    main()
