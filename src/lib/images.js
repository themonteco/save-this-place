// Shrinking photos in the browser: full-size for the place page, tiny previews for lists and the map.

export async function compressImage(file, maxW = 1000, q = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, maxW / img.width);
        const w = Math.round(img.width * s), h = Math.round(img.height * s);
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", q));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// A small preview of a photo, for lists and the map.
// Accepts a picked file or a photo already stored as a data URL.
export async function thumbOf(source) {
  try {
    const file = typeof source === "string" ? await (await fetch(source)).blob() : source;
    return await compressImage(file, 96, 0.6);
  } catch (e) { return null; }
}
