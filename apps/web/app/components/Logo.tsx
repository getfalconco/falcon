/**
 * The Falcon wing, from public/brand, in dark ink for light surfaces. A picture, not a one-color mask, because its
 * shading is part of the drawing. Its files are scaled for each place it stands in, one per screen density, so the
 * fine lines stay sharp: a new size needs its own files.
 */
export default function Logo({ size }: { size: 20 | 28 | 34 }) {
  const file = (density: number) => `/brand/wing-dark-${size * density}.png`;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- already at its exact size
    <img src={file(1)} srcSet={`${file(1)} 1x, ${file(2)} 2x, ${file(3)} 3x`} width={size} height={size} alt="" className="block" />
  );
}
