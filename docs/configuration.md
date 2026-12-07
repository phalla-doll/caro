# Configuration & Output Reference

← [Back to Main README](../README.md)

## Popup Settings

Click the **Caro** icon in the Chrome toolbar to configure preferences (persisted in `chrome.storage.local`). Local toggles save immediately; Cloud Sync fields save when clicking **Save Settings**.

| Setting | Options / Default | Description |
| :--- | :--- | :--- |
| **Format** (`downloadMode`) | `Subfolder` (default) / `ZIP Archive` | Save individual files into a subfolder or bundle them into one `.zip` archive per post. |
| **Show Button On** (`minSlides`) | `Carousels (2+)` (default) / `All Media (1+)` | Shows the Save button for carousels plus any enabled single-media types, or for all supported media. |
| **Include Single Photos** (`includeSinglePhotos`) | `On` (default) / `Off` | In `Carousels (2+)` mode, also shows the Save button on posts with one photo. |
| **Include Single Videos** (`includeSingleVideos`) | `On` (default) / `Off` | In `Carousels (2+)` mode, also shows the Save button on posts with one video. Single GIFs are available in `All Media (1+)` mode. |
| **Base Folder** (`baseFolder`) | `X_Carousels` | Root subfolder inside Chrome's `Downloads/` directory (live path preview updates as you type). |
| **Include `metadata.json`** | `On` (default) / `Off` | Saves full post metadata (author, caption, timestamps, original URLs) alongside media. |
| **Hide Promoted Ads** | `On` (default) / `Off` | Hides promoted and boosted posts on X. |
| **Instagram → Download Photos** (`instagramPhotosEnabled`) | `On` (default) / `Off` | Shows the download icon on Instagram photo posts and carousels. |
| **Instagram → Download Reels** (`instagramReelsEnabled`) | `On` (default) / `Off` | Shows the download icon in the Reel action bar in the feed and Reels viewer. |
| **Cloud Sync** (`syncMode`) | `Local` (default) / `Both` / `Cloud` | Choose local-only downloads, local + cloud sync, or cloud-only sync. |
| **API Endpoint URL** (`apiUrl`) | URL (optional) | Phase 2 backend endpoint (`POST /api/carousels`); Caro requests optional host permission on save. |
| **Personal API Key** (`apiKey`) | Secret token (optional) | Sent as both `Authorization: Bearer <key>` and `X-API-Key: <key>` (includes show/hide toggle). |
| **Clear History** | Two-step button | Arms for 3 seconds (`Confirm Clear?`) and clears `savedPostIds` checkmark history. |

---

## Output Filesystem Layout

### Subfolder Mode

```text
Downloads/
└── X_Carousels/
    └── {author_handle}/
        └── {postId}/
            ├── 01.jpg
            ├── 02.mp4
            ├── 03.mp4
            └── metadata.json
```

### ZIP Archive Mode

```text
Downloads/
└── X_Carousels/
    └── {author_handle}/
        └── {postId}.zip   (contains 01.jpg, 02.mp4, ..., metadata.json)
```

Each folder or archive groups by `{author_handle}` and `{postId}` so every saved file traces back to `https://x.com/{author_handle}/status/{postId}`.

### Instagram Photos

Click the Caro icon in the Instagram post's action bar. A single photo saves to `Downloads/Instagram_Photos/{username}/{shortcode}.jpg`. Carousel photos save to `Downloads/Instagram_Photos/{username}/{shortcode}/`, with filenames such as `01.jpg` and `02.jpg`. Caro uses the extension that matches the served image format.

In a mixed carousel, Caro saves the photo slides. The filenames reflect their original positions, so a video in position 2 leaves a gap between `01.jpg` and `03.jpg`.

### Instagram Reels

Click the Reel download icon to start saving. Caro can save public Reels with a complete MP4 when Instagram reports no explicit download restriction. If eligibility is unknown when Caro shows the button, it checks when you click.

Reels save directly to `Downloads/Instagram_Reels/{username}/{shortcode}.mp4`. Caro checks higher resolutions first and uses bitrate to rank variants at the same resolution. It tries the next candidate when one is unavailable and checks the public Reel page for fresh links if the loaded candidates fail. Subfolder, ZIP, metadata, and Cloud Sync settings apply to X downloads.

### TikTok Videos

In the TikTok feed or on an individual public video page, click the Caro download icon in the action bar. Caro prefers the highest-quality watermark-free MP4 and falls back to TikTok's regular video when needed. Files save directly to `Downloads/TikTok/{username}/{postId}.mp4`.

---

## Normalized Payload (`metadata.json` & Cloud API Body)

```json
{
  "postId": "1894520193847562001",
  "postUrl": "https://x.com/handle_name/status/1894520193847562001",
  "author": {
    "handle": "handle_name",
    "displayName": "Display Name",
    "userId": "123456789"
  },
  "caption": "Full text of the post...",
  "createdAt": "2026-12-01T14:22:00.000Z",
  "savedAt": "2026-12-02T07:30:00.000Z",
  "slideCount": 3,
  "slides": [
    {
      "index": 1,
      "type": "photo",
      "url": "https://pbs.twimg.com/media/Example1.jpg?name=orig",
      "extension": "jpg",
      "width": 2048,
      "height": 1365
    },
    {
      "index": 2,
      "type": "video",
      "url": "https://video.twimg.com/ext_tw_video/1/vid/1080x1920/high.mp4",
      "extension": "mp4",
      "bitrate": 2176000
    }
  ]
}
```

For Phase 2 PostgreSQL / Supabase table definitions, see [phase2/schema.sql](../phase2/schema.sql).
