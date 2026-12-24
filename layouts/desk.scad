include <gaming-drawer-organizer/desk-cable-panel/cable_panel.scad>
include <marker.scad>
module panel_segment(index) { viewer_marker(index); }
module splice() { viewer_marker(3); }
module clamp_body(height, mounting_holes) { viewer_marker(4); }
module pressure_pad() { viewer_marker(5); }
