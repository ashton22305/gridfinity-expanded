# Gridfinity Expanded

Design [Gridfinity](https://gridfinity.xyz/) bins in any shape, in your browser, and export them as printable STL files.

**Try it: [gridfinityexpanded.ashtonsouth.me](https://gridfinityexpanded.ashtonsouth.me)**

![Two irregular bins in the shape editor, with the 3D preview alongside](./docs/images/app.png)

- Paint bins cell by cell, including L-shapes, U-shapes, and rings.
- Open up outer walls and draw internal dividers at any angle.
- Split bins that are too big for your printer into parts that fit its bed.
- Add magnet and M3 screw recesses.

Everything runs locally. There is no server, and designs are not saved when you close the page.

## Run it yourself

You need Node.js 22.

```sh
npm install
npm run dev
```

## Learn more

- [How the app works](./docs/architecture.md): how a design becomes an STL, and where to find things in the code. Start here.
- [How a bin is built](./docs/geometry.md): dimensions, coordinates, and the 3D modelling steps.
- [Contributing](./CONTRIBUTING.md): commands, checks, and pull requests.

Released under the [MIT License](./LICENSE).
