include <Lumina-Layers/scripts/swatch_box.scad>
include <marker.scad>
module box_body() { viewer_marker(0); }
module lid() {} // the design only lays the lid beside the box for printing
// Same placement as assembled_lid_transform() in generate_swatch_box.py, from the design's own numbers.
if (part == "assembly" || part == "exploded")
    translate([-(gap + lid_wall), ly - gap - lid_wall, plate_inner_z + plate + (part == "exploded" ? 45 : 0)])
        rotate([180, 0, 0]) viewer_marker(1);
