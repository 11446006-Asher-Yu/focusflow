// Each frame specifies its source rectangle and the width of the shoes.
// A constant height per actor and a crop centered on the shoes anchor pose changes to the floor.
export const PORTRAIT_ATLASES = {
  junior: {
    size: [1254, 1254],
    frames: {
      rest: [197, 4, 254, 607, 154],
      warm: [824, 3, 208, 607, 148],
      think: [218, 631, 204, 607, 164],
      gesture: [741, 631, 356, 607, 183],
    },
  },
  player: {
    size: [1254, 1254],
    frames: {
      rest: [225, 12, 196, 598, 144],
      warm: [786, 12, 300, 598, 153],
      think: [230, 638, 194, 598, 143],
      gesture: [799, 638, 264, 598, 167],
    },
  },
  teacher: {
    size: [1254, 1254],
    frames: {
      rest: [245, 1, 162, 619, 107],
      warm: [757, 2, 318, 619, 107],
      think: [237, 629, 182, 619, 115],
      gesture: [794, 628, 254, 619, 116],
    },
  },
  librarian: {
    size: [1254, 1254],
    frames: {
      rest: [212, 11, 222, 607, 72],
      warm: [825, 10, 226, 607, 72],
      think: [187, 636, 266, 607, 72],
      gesture: [817, 636, 260, 607, 71],
    },
  },
}
