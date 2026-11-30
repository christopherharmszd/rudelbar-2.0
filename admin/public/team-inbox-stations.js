export function teamInboxStations(stations, requests) {
  const stationsWithRequests = new Set(requests.map(request => request.stationId));
  return stations.filter(station => station.enabled !== false || stationsWithRequests.has(station.id));
}
