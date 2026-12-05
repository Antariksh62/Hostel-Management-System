import { useQuery } from '@tanstack/react-query';
import api from '@/services/api';

/** Authoritative room inventory from GET /api/rooms/inventory — never hardcode room numbers in the UI. */
export function useRoomInventory() {
  const query = useQuery({
    queryKey: ['room-inventory'],
    queryFn: () => api.get('/rooms/inventory').then((r) => r.data),
    staleTime: 10 * 60 * 1000,
  });

  const rooms = query.data?.rooms || [];
  const floors = query.data?.floors || [];
  const roomSet = new Set(rooms.map((r) => r.roomNumber));

  return {
    ...query,
    isLoaded: Boolean(query.data),
    rooms,
    floors,
    totalRooms: query.data?.totalRooms ?? 0,
    totalBeds: query.data?.totalBeds ?? 0,
    maxStudentsPerRoom: query.data?.maxStudentsPerRoom ?? null,
    isValidRoom: (roomNumber) => roomSet.has(String(roomNumber ?? '').trim()),
    rangeLabel: floors.length ? `${floors[0].first}–${floors[floors.length - 1].last}` : '',
  };
}
