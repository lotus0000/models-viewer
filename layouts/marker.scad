// Stands in for a part, so its place can be read from the exported tree. See layouts.mjs.
module viewer_marker(i) { cube([is_num(i) ? 900001 + i : 900000, 7, 7]); }
