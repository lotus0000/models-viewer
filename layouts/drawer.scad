include <gaming-drawer-organizer/main.scad>
include <marker.scad>
// Numbers follow the order of "parts" in layouts.json. A kind not listed gives undef: an unknown part.
module contour_tray(kind) { viewer_marker(search([kind], ["dualsense", "switch_pro", "switch2_pro", "xbox"])[0]); }
module portal_left_half() { viewer_marker(4); }
module portal_right_half() { viewer_marker(5); }
module connector_key() { viewer_marker(6); }
