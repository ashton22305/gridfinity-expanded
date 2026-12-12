# How a bin is built

This page follows one bin through [`src/lib/geometry/gridfinity.ts`](../src/lib/geometry/gridfinity.ts). The code uses [Manifold](https://github.com/elalish/manifold), a library that adds, subtracts, and intersects solid shapes. For how this fits into the app, see [How the app works](./architecture.md).

## Dimensions

All sizes are in millimetres and live in [`src/lib/gridfinitySpec.ts`](../src/lib/gridfinitySpec.ts). That file separates sizes needed for Gridfinity compatibility from this app's own defaults, and links to its sources.

Here is one wall of a bin from the side, not to scale:

```text
 height ┤ ██
        │ ██
        │ ██   cavity
        │ ██
        │ ██▄           ← fillet: rounds the floor into the wall
    8.2 ┤ ███████████   ← top of the floor, where the cavity starts
    7.0 ┤ ███████████   ← the floor is 1.2 thick, from here up
   4.75 ┤ ███████████   ← top of the stepped base
        │  ██████████
        │   █████████   stepped base that sits in a Gridfinity baseplate
      0 ┤    ████████
```

A cell is 42 wide, and a height unit is 7. The bin stops 0.25 short of the cell edge on every side, so neighbouring bins do not rub.

## Coordinates

The editor counts rows **down** the screen. In 3D and in the STL, Y points **up**, so the design has to be flipped or every bin would come out as a mirror image.

`buildBinParameters` does this once, before any geometry is built, using the helpers in [`src/lib/coordinates.ts`](../src/lib/coordinates.ts). All bins are flipped together around the whole design, so they keep their positions relative to each other. Parts are numbered before the flip, so their numbers follow the editor's order.

Nothing should flip the data again. The viewer only tips the model over, because its own "up" is Y and ours is Z, and starts the camera at an angle that matches the editor.

## Building the solid

`buildBinSolid` makes the whole bin first:

1. **Base.** Make one stepped Gridfinity base and copy it under every cell.
2. **Body.** Merge the cells into one outline, shrink it by the 0.25 clearance, round its corners, and extend it up to the bin's height.
3. **Cavity.** Shrink the outline by the wall thickness, add the openings, and remove the internal walls. Turn the result into a solid with rounded lower edges and subtract it from the body.
4. **Recesses.** Subtract the magnet and screw holes.

`generateGeometry` then slices the finished bin into parts. Cutting last means walls and fillets line up exactly across a cut.

## The rounded cavity

This is the hardest part of the code. The goal is the shape a ball would carve by rolling around the bottom of the cavity.

`roundedCavity` first rounds the cavity's inward-pointing corners. It then shrinks the outline by the fillet radius. This smaller outline, called the **seed**, is the area the ball's centre can reach. Internal walls may divide it into several regions, and each one is built separately.

For each region, `sweptRegionMesh` builds the surface directly:

1. Grow the seed back by the radius to get the **wall** outline.
2. Match each point on the wall to the nearest point on the seed.
3. Join each pair with a quarter circle, from the floor up to the wall.
4. Continue straight up, then close the top and bottom.

**Why not let Manifold do it?** It can, with an operation called a Minkowski sum, but that is slow. We still use it (`sphericalSweep`) when a region has a waist so narrow that neighbouring wall points match up with distant parts of the seed. Joining those would bridge the gap.

**Why not assemble it from simpler shapes?** We tried. Pieces that nearly touch along a curve leave tiny flat steps in the fillet once coordinates are rounded. Loose tolerances caused the same problem. A single mesh has no seams, so it avoids this.

## From solid to triangles

STL files store less precise numbers than Manifold uses. Points that were very slightly apart can become equal, leaving holes or zero-area triangles that confuse slicers.

`manifoldTriangles`, in [`src/lib/geometry/manifold.ts`](../src/lib/geometry/manifold.ts), prevents this. It merges points within the same 0.001 mm grid step, removes triangles that collapse, and repairs the neighbours of any that became flat.

The result is a plain list of triangles that share no points. This is what an STL contains, and it also gives the preview crisp, flat faces.

## What the code assumes

Each bin's cells should be connected edge to edge. Holes in the middle are fine. The geometry code does not check this or anything else about its input, and it does not check its own output.

Instead, `npm run check:manifold` builds a range of bins and tests each part for holes, overlapping or flat triangles, missing internal walls, and steps in the fillet. Run it after any change here.
