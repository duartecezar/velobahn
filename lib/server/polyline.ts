/** Decode a Google encoded polyline into GeoJSON-order [longitude, latitude] pairs. */
export function decodePolyline(points: string, precision: number): [number, number][] {
  const coordinates: [number, number][] = [];
  const factor = 10 ** precision;
  let index = 0;
  let latitude = 0;
  let longitude = 0;

  const nextValue = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;

    do {
      if (index >= points.length) throw new Error("Invalid encoded polyline");
      byte = points.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    return result & 1 ? ~(result >> 1) : result >> 1;
  };

  while (index < points.length) {
    latitude += nextValue();
    longitude += nextValue();
    coordinates.push([longitude / factor, latitude / factor]);
  }

  return coordinates;
}
