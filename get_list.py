"""Write photos.json (photo name -> Drive file id, and who is who). No photos are downloaded.

Usage: python get_list.py DRIVE_FOLDER_ID SISTER_USERNAME BROTHER_USERNAME   (folder must be shared by link)
photos.json lets people open the photos, so it is kept out of GitHub.
"""
import html
import json
import re
import sys
import urllib.request

folder, sister, brother = sys.argv[1:]
url = f"https://drive.google.com/embeddedfolderview?id={folder}#list"
with urllib.request.urlopen(url, timeout=60) as r:
    page = r.read().decode()
found = re.findall(r'id="entry-([\w-]+)".*?flip-entry-title">([^<]+)<', page, re.S)
photos = {html.unescape(name): pid for pid, name in found}
if not photos or len(photos) != len(found):
    sys.exit(f"Problem: {len(found)} photos found, {len(photos)} different names.")
with open("photos.json", "w", encoding="utf-8") as f:
    json.dump({"photos": photos, "roles": {sister: "sister", brother: "brother"}}, f, indent=0)
print(f"{len(photos)} photos listed in photos.json")
