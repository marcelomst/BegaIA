// Path: /root/begasist/lib/config/hotelConfig.client.ts
export async function fetchHotelConfig(hotelId: string) {
  const res = await fetch(`/api/config?hotelId=${encodeURIComponent(hotelId)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("No se pudo traer la configuración del hotel");
  return await res.json();
}
