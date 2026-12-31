# Data Model: Core Rig & Keyframe Editor (v1)

**Schema Version**: `"1.0"`

All three file types are UTF-8 JSON formatted with 2-space indentation and trailing newline.

## 1. Shared Primitives

### `Point2D`
```json
{ "x": 200, "y": 150 }
```

### `Transform2D`
All fields optional when serialized in sparse overrides; defaults in rest pose:
- `x`: `number` (default `0`)
- `y`: `number` (default `0`)
- `rotation`: `number` (degrees, clockwise, default `0`)
- `scaleX`: `number` (default `1`)
- `scaleY`: `number` (default `1`)
- `opacity`: `number` (`0..1`, default `1`)

### `Style`
- `fill`: `string` (CSS color or `"none"`, default `"none"`)
- `stroke`: `string` (CSS color or `"none"`, default `"none"`)
- `strokeWidth`: `number` (`>= 0`, default `0`)
- `strokeLinecap`: `"butt" | "round" | "square"` (optional)
- `strokeLinejoin`: `"miter" | "round" | "bevel"` (optional)

### `ShapeGeometry` (discriminated union on `kind`)
- `{ "kind": "path", "d": string }`
- `{ "kind": "rect", "x": number, "y": number, "width": number, "height": number, "rx"?: number, "ry"?: number }`
- `{ "kind": "circle", "cx": number, "cy": number, "r": number }`
- `{ "kind": "ellipse", "cx": number, "cy": number, "rx": number, "ry": number }`
- `{ "kind": "polygon", "points": string }`
- `{ "kind": "line", "x1": number, "y1": number, "x2": number, "y2": number }`

---

## 2. Rig File (`rig.vstudio.json`)

```json
{
  "schemaVersion": "1.0",
  "type": "rig",
  "name": "Pip the Bot",
  "canvas": {
    "width": 500,
    "height": 500,
    "background": "#0f172a"
  },
  "root": {
    "id": "root",
    "name": "Root",
    "type": "group",
    "visible": true,
    "pivot": { "x": 250, "y": 250 },
    "transform": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1, "opacity": 1 },
    "children": [
      {
        "id": "torso",
        "name": "Torso",
        "type": "group",
        "visible": true,
        "pivot": { "x": 250, "y": 290 },
        "transform": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1, "opacity": 1 },
        "children": [
          {
            "id": "torso_body",
            "name": "Torso Body",
            "type": "shape",
            "visible": true,
            "pivot": { "x": 250, "y": 265 },
            "transform": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1, "opacity": 1 },
            "geometry": { "kind": "rect", "x": 200, "y": 205, "width": 100, "height": 120, "rx": 24 },
            "style": { "fill": "#38bdf8", "stroke": "#0c4a6e", "strokeWidth": 4 }
          }
        ]
      }
    ]
  }
}
```

### Invariants
- Every node `id` MUST be unique across the entire rig tree.
- `root.type` MUST be `"group"`.
- Draw order is depth-first traversal of `children` arrays (earlier = behind, later = in front).

---

## 3. Pose File (`poses/<name>.pose.json`)

```json
{
  "schemaVersion": "1.0",
  "type": "pose",
  "name": "Wave High",
  "rig": "../rig.vstudio.json",
  "nodes": {
    "right_upper_arm": { "rotation": -125 },
    "right_forearm": { "rotation": -35 },
    "head": { "rotation": 8 }
  }
}
```

### Semantics
- Each entry in `nodes` is keyed by semantic `nodeId` from the referenced rig.
- Present properties override the rig's rest-pose transform for that node (absolute local values); omitted properties inherit from the rig.

---

## 4. Animation File (`animations/<name>.anim.json`)

```json
{
  "schemaVersion": "1.0",
  "type": "animation",
  "name": "Friendly Wave",
  "rig": "../rig.vstudio.json",
  "duration": 1.6,
  "fps": 24,
  "loop": true,
  "tracks": [
    {
      "nodeId": "right_upper_arm",
      "property": "rotation",
      "keyframes": [
        { "time": 0, "value": 0, "easing": "easeInOut" },
        { "time": 0.4, "value": -125, "easing": "easeInOut" },
        { "time": 1.2, "value": -125, "easing": "easeInOut" },
        { "time": 1.6, "value": 0, "easing": "easeInOut" }
      ]
    }
  ]
}
```

### Semantics
- `property` is one of `"x" | "y" | "rotation" | "scaleX" | "scaleY" | "opacity"`.
- `easing` on keyframe `i` defines the curve from keyframe `i` to keyframe `i + 1`: `"linear" | "easeIn" | "easeOut" | "easeInOut" | "step"` (defaults to `"linear"` if omitted).
- Keyframes are evaluated in ascending `time` order; interpolation is strictly numerical (including rotation angles crossing 0°/360° or negative values).
- For timestamps before the first keyframe, evaluate to the first keyframe's value; after the last keyframe, hold the last keyframe's value.
- Tracks referencing missing `nodeId`s are ignored during playback and reported as non-blocking warnings.
- Unknown extra metadata fields on rig, node, pose, and animation objects are preserved on round-trip save.

---

## 5. File-Sync REST + SSE Contract

- `GET /api/characters` → `{ characters: Array<{ id, name, rigPath, poses: string[], animations: string[] }> }`
- `GET /api/file?path=<relPath>` → `{ path, content, mtimeMs, hash }` (404 if missing, 400 if path escapes workspace `characters/` root)
- `PUT /api/file` `{ path, content }` → `{ ok: true, path, hash, mtimeMs }` (atomic write, records self-write hash)
- `POST /api/file` `{ path, content }` → creates a new `.pose.json` or `.anim.json` file (409 if exists)
- `GET /api/events` → SSE stream emitting `file-changed` `{ path, hash, eventType }` on external disk changes
