"""Write photos.json (photo name -> Drive file id). No photos are downloaded.

Usage: python get_list.py DRIVE_FOLDER_ID   (folder must be shared by link)
photos.json lets people open the photos, so it is kept out of GitHub.
"""
import html
import json
import re
import sys
import urllib.request

url = f"https://drive.google.com/embeddedfolderview?id={sys.argv[1]}#list"
with urllib.request.urlopen(url, timeout=60) as r:
    page = r.read().decode()
found = re.findall(r'id="entry-([\w-]+)".*?flip-entry-title">([^<]+)<', page, re.S)
photos = {html.unescape(name): pid for pid, name in found}
if not photos or len(photos) != len(found):
    sys.exit(f"Problem: {len(found)} photos found, {len(photos)} different names.")
with open("photos.json", "w", encoding="utf-8") as f:
    json.dump(photos, f, indent=0)
print(f"{len(photos)} photos listed in photos.json")
