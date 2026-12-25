// A phone stand in two parts. The back slides into the base; no glue, no supports.
// The phone sits on a shelf, high enough for its charging plug, and the cable leaves through the back.
part = "assembly"; // "assembly", "exploded", "back" or "base"

slot_width = 7;    // opening in the shelf for the plug
shelf_height = 50; // from the bottom of the back to the top of the shelf

width = 74;        // of the back
height = 128;
thick = 6;
lean = 20;         // degrees
gap = 0.3;         // between the back and the base, all round
foot = 16;         // how deep the back sits in the base
$fn = 64;

module rounded(w, h, r) { hull() for (x = [r - w / 2, w / 2 - r], y = [r, h - r]) translate([x, y]) circle(r); }

// Lies on its back, as printed: x across, y up the stand, z towards the phone.
module back() {
  difference() {
    union() {
      linear_extrude(thick) difference() {
        union() { rounded(width, height, 14); translate([-width / 2, 0]) square([width, 20]); }
        translate([0, shelf_height + 14]) rounded(38, height - shelf_height - 30, 19); // lighter, and it looks better
      }
      // The shelf, with a rim that keeps the phone from sliding off. 45 degrees, so it prints without supports.
      translate([-width / 2 + 5, 0, 0]) rotate([90, 0, 90]) linear_extrude(width - 10)
        polygon([[shelf_height - 12, thick - 1], [shelf_height - 5, thick + 6], [shelf_height - 5, thick + 18], [shelf_height + 4, thick + 18],
          [shelf_height + 4, thick + 16.5], [shelf_height, thick + 12.5], [shelf_height, thick - 1]]);
    }
    // The slot for the plug goes through the shelf, open at the front.
    translate([-slot_width / 2, shelf_height - 20, thick]) cube([slot_width, 40, 40]);
    // The way out for the cable.
    translate([0, foot + 5, -1]) linear_extrude(thick + 2) rounded(30, 13, 6.5);
  }
}

module base() {
  difference() {
    union() {
      linear_extrude(6) translate([0, -34]) rounded(90, 104, 16);
      hull() {
        linear_extrude(6) translate([0, -15]) rounded(86, 32, 8);
        translate([0, 0, 19]) linear_extrude(1) translate([0, -8]) rounded(82, 20, 8);
      }
    }
    seat() translate([-width / 2 - gap, 0, -gap]) cube([width + 2 * gap, 60, thick + 2 * gap]);
  }
}

// Where the back goes: its foot 4 mm above the table, leaning away from the phone.
module seat() { translate([0, 1, 4]) rotate([90 - lean, 0, 0]) children(); }

if (part == "back") back();
else if (part == "base") base();
else {
  base();
  translate(part == "exploded" ? [0, 17, 47] : [0, 0, 0]) seat() back();
}
