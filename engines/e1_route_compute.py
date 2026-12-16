import os
import sys
import time
import heapq
import logging
from collections import deque
from datetime import datetime, timedelta
from typing import Dict, List, Set, Any, Optional

logging.basicConfig(level=logging.INFO, format="%(asctime)s [E1-WORKER] %(message)s")

DAYS_MAP = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]


def time_to_min(time_str: str) -> int:
    if not time_str:
        return 0
    parts = time_str.strip().split(":")
    try:
        hh = int(parts[0])
        mm = int(parts[1]) if len(parts) > 1 else 0
        return hh * 60 + mm
    except (ValueError, IndexError):
        return 0


def min_to_time(minutes: int) -> str:
    hh = (minutes // 60) % 24
    mm = minutes % 60
    return f"{hh:02d}:{mm:02d}"


def get_day_of_week(date_str: str) -> str:
    dt = datetime.fromisoformat(date_str.strip())
    return DAYS_MAP[dt.weekday()]


def is_train_running(running_days: Set[str], req_date_str: str, stop_day_no: int) -> bool:
    if not running_days:
        return True
    req_dt = datetime.fromisoformat(req_date_str.strip())
    start_dt = req_dt - timedelta(days=(stop_day_no - 1))
    return DAYS_MAP[start_dt.weekday()] in running_days


def _calc_duration_min(dep_time: str, arr_time: str, day_diff: int = 0) -> int:
    dur = day_diff * 1440 + (time_to_min(arr_time) - time_to_min(dep_time))
    return dur + 1440 if dur < 0 else dur


def _build_graph_leg(
    index_service,
    t_no: str,
    u: str,
    u_stop: Dict[str, Any],
    v_stop: Dict[str, Any],
    prev_legs: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    layover_min = 0
    if prev_legs:
        prev_arr_min = time_to_min(prev_legs[-1]["arrival_time"])
        curr_dep_min = time_to_min(u_stop["departure_time"])
        layover_min = curr_dep_min - prev_arr_min
        if layover_min < 0:
            layover_min += 1440
        if layover_min < 30:
            return None

    u_dist = float(u_stop.get("distance_km") or 0.0)
    v_dist = float(v_stop.get("distance_km") or 0.0)
    edge_dist = round(max(0.0, v_dist - u_dist), 1)
    dur_m = _calc_duration_min(u_stop["departure_time"], v_stop["arrival_time"])

    return {
        "train_no": t_no,
        "train_name": index_service.trains.get(t_no, {}).get("train_name", f"Train {t_no}"),
        "from": u,
        "to": v_stop["station_code"],
        "departure_time": u_stop["departure_time"],
        "arrival_time": v_stop["arrival_time"],
        "distance_km": edge_dist,
        "duration_min": dur_m,
        "layover_min": layover_min,
    }


def _pack_graph_result(algo_name: str, src: str, dst: str, path: List[str], legs: List[Dict[str, Any]], dist_override: Optional[float] = None) -> Dict[str, Any]:
    total_dist = dist_override if dist_override is not None else sum(leg.get("distance_km", 0.0) for leg in legs)
    total_duration = sum(l.get("duration_min", 0) for l in legs)
    if len(legs) > 1:
        total_duration += legs[1].get("layover_min", 0)
    return {
        "algorithm": algo_name,
        "source": src,
        "destination": dst,
        "total_distance_km": round(total_dist, 1),
        "total_duration_min": total_duration,
        "path": path,
        "legs_count": len(legs),
        "legs": legs,
    }


def search_direct(source: str, destination: str, date_str: str, index_service) -> List[Dict[str, Any]]:
    src = source.strip().upper()
    dst = destination.strip().upper()

    if not index_service.stationExists(src) or not index_service.stationExists(dst):
        return []

    src_stops = index_service.station_trains.get(src, [])
    dst_stops = index_service.station_trains.get(dst, [])
    if not src_stops or not dst_stops:
        return []

    common_trains = {s[0] for s in src_stops}.intersection({s[0] for s in dst_stops})
    results = []

    for t_no in common_trains:
        s_stop = index_service.train_stop_map.get(t_no, {}).get(src)
        d_stop = index_service.train_stop_map.get(t_no, {}).get(dst)
        if not s_stop or not d_stop or s_stop["stop_seq"] >= d_stop["stop_seq"]:
            continue

        t_running = index_service.running_days.get(t_no, set())
        if not is_train_running(t_running, date_str, s_stop["day_no"]):
            continue

        duration_min = _calc_duration_min(
            s_stop["departure_time"],
            d_stop["arrival_time"],
            d_stop["day_no"] - s_stop["day_no"],
        )
        dist_km = round(max(0.0, float(d_stop.get("distance_km") or 0.0) - float(s_stop.get("distance_km") or 0.0)), 1)

        train_name = index_service.trains.get(t_no, {}).get("train_name", f"Train {t_no}")
        src_info = index_service.stations.get(src, {})
        dst_info = index_service.stations.get(dst, {})

        results.append({
            "mode": "DIRECT",
            "train_no": t_no,
            "train_name": train_name,
            "source": src,
            "source_name": src_info.get("station_name", src),
            "destination": dst,
            "destination_name": dst_info.get("station_name", dst),
            "departure_time": s_stop["departure_time"],
            "arrival_time": d_stop["arrival_time"],
            "departure_day_no": s_stop["day_no"],
            "arrival_day_no": d_stop["day_no"],
            "duration_min": duration_min,
            "duration_formatted": f"{duration_min // 60}h {duration_min % 60}m",
            "distance_km": dist_km,
            "distance_formatted": f"{dist_km} km",
            "stops_count": d_stop["stop_seq"] - s_stop["stop_seq"],
            "running_days": sorted(list(t_running)),
        })

    results.sort(key=lambda r: (r["distance_km"], r["duration_min"], r["departure_time"]))
    return results


def dijkstra_shortest_path(source: str, destination: str, date_str: str, index_service) -> Optional[Dict[str, Any]]:
    src = source.strip().upper()
    dst = destination.strip().upper()
    if not index_service.stationExists(src) or not index_service.stationExists(dst):
        return None

    pq = [(0.0, src, [src], [])]
    min_distances = {src: 0.0}

    while pq:
        dist_km, u, path, legs = heapq.heappop(pq)
        if u == dst and legs:
            return _pack_graph_result("DIJKSTRA", src, dst, path, legs, dist_km)
        if dist_km > min_distances.get(u, float("inf")) or len(legs) >= 2:
            continue

        for train_tuple in index_service.station_trains.get(u, []):
            t_no = train_tuple[0]
            t_stops = index_service.stopsOfTrain(t_no)
            u_idx = next((i for i, st in enumerate(t_stops) if st["station_code"] == u), -1)
            if u_idx == -1:
                continue
            u_stop = t_stops[u_idx]

            for v_stop in t_stops[u_idx + 1:]:
                v = v_stop["station_code"]
                new_leg = _build_graph_leg(index_service, t_no, u, u_stop, v_stop, legs)
                if not new_leg:
                    continue
                new_dist = round(dist_km + new_leg["distance_km"], 1)
                if new_dist < min_distances.get(v, float("inf")):
                    min_distances[v] = new_dist
                    heapq.heappush(pq, (new_dist, v, path + [v], legs + [new_leg]))

    return None


def bfs_shortest_transfers(source: str, destination: str, date_str: str, index_service) -> Optional[Dict[str, Any]]:
    src = source.strip().upper()
    dst = destination.strip().upper()
    if not index_service.stationExists(src) or not index_service.stationExists(dst):
        return None

    queue = deque([(src, [src], [])])
    visited = {src}

    while queue:
        u, path, legs = queue.popleft()
        if u == dst and legs:
            return _pack_graph_result("BFS", src, dst, path, legs)
        if len(legs) >= 2:
            continue

        for train_tuple in index_service.station_trains.get(u, []):
            t_no = train_tuple[0]
            t_stops = index_service.stopsOfTrain(t_no)
            u_idx = next((i for i, st in enumerate(t_stops) if st["station_code"] == u), -1)
            if u_idx == -1:
                continue
            u_stop = t_stops[u_idx]

            for v_stop in t_stops[u_idx + 1:]:
                v = v_stop["station_code"]
                if v in visited:
                    continue
                visited.add(v)
                new_leg = _build_graph_leg(index_service, t_no, u, u_stop, v_stop, legs)
                if new_leg:
                    queue.append((v, path + [v], legs + [new_leg]))

    return None


def dfs_find_all_paths(source: str, destination: str, date_str: str, index_service, max_depth: int = 2) -> List[Dict[str, Any]]:
    src = source.strip().upper()
    dst = destination.strip().upper()
    if not index_service.stationExists(src) or not index_service.stationExists(dst):
        return []

    discovered_paths = []

    def dfs(u: str, current_path: List[str], current_legs: List[Dict[str, Any]], depth: int):
        if u == dst and current_legs:
            discovered_paths.append(_pack_graph_result("DFS", src, dst, list(current_path), list(current_legs)))
            return
        if depth >= max_depth:
            return

        for train_tuple in index_service.station_trains.get(u, []):
            t_no = train_tuple[0]
            t_stops = index_service.stopsOfTrain(t_no)
            u_idx = next((i for i, st in enumerate(t_stops) if st["station_code"] == u), -1)
            if u_idx == -1:
                continue
            u_stop = t_stops[u_idx]

            for v_stop in t_stops[u_idx + 1:]:
                v = v_stop["station_code"]
                if v in current_path:
                    continue
                leg_info = _build_graph_leg(index_service, t_no, u, u_stop, v_stop, current_legs)
                if not leg_info:
                    continue
                current_path.append(v)
                current_legs.append(leg_info)
                dfs(v, current_path, current_legs, depth + 1)
                current_path.pop()
                current_legs.pop()

    dfs(src, [src], [], 0)
    return discovered_paths


def search_connecting(source: str, destination: str, date_str: str, index_service, max_results: int = 10, algorithm: str = "dijkstra") -> List[Dict[str, Any]]:
    src = source.strip().upper()
    dst = destination.strip().upper()
    if not index_service.stationExists(src) or not index_service.stationExists(dst):
        return []

    forward_stops = {}
    for s in index_service.station_trains.get(src, []):
        t1 = s[0]
        t1_stops = index_service.stopsOfTrain(t1)
        s_idx = next((idx for idx, st in enumerate(t1_stops) if st["station_code"] == src), -1)
        if s_idx == -1:
            continue
        s_stop = t1_stops[s_idx]
        if not is_train_running(index_service.running_days.get(t1, set()), date_str, s_stop["day_no"]):
            continue
        for x_stop in t1_stops[s_idx + 1:]:
            x_code = x_stop["station_code"]
            if x_code != dst:
                forward_stops.setdefault(x_code, []).append((t1, s_stop, x_stop))

    backward_stops = {}
    for s in index_service.station_trains.get(dst, []):
        t2 = s[0]
        t2_stops = index_service.stopsOfTrain(t2)
        d_idx = next((idx for idx, st in enumerate(t2_stops) if st["station_code"] == dst), -1)
        if d_idx == -1:
            continue
        d_stop = t2_stops[d_idx]
        for x_stop in t2_stops[:d_idx]:
            x_code = x_stop["station_code"]
            if x_code != src:
                backward_stops.setdefault(x_code, []).append((t2, x_stop, d_stop))

    candidate_hubs = set(forward_stops.keys()).intersection(set(backward_stops.keys()))
    if not candidate_hubs:
        return []

    min_heap = []
    seen_sigs = set()
    counter = 0

    algo_key = str(algorithm).lower()
    algo_label = "DIJKSTRA (Min Distance)"
    if algo_key == "bfs":
        algo_label = "BFS (Optimal Transfers)"
    elif algo_key == "dfs":
        algo_label = "DFS (Corridor Explorer)"

    s_dt = datetime.fromisoformat(date_str.strip())

    for hub in candidate_hubs:
        for t1, s_stop, x_stop1 in forward_stops[hub]:
            for t2, x_stop2, d_stop in backward_stops[hub]:
                if t1 == t2:
                    continue

                t1_dep_min = time_to_min(s_stop["departure_time"])
                t1_arr_min = time_to_min(x_stop1["arrival_time"])
                leg1_days = x_stop1["day_no"] - s_stop["day_no"]
                leg1_dur = _calc_duration_min(s_stop["departure_time"], x_stop1["arrival_time"], leg1_days)

                t2_dep_min = time_to_min(x_stop2["departure_time"])
                layover_min = t2_dep_min - t1_arr_min
                if layover_min < 0:
                    layover_min += 1440

                if layover_min < 30 or layover_min > 1440:
                    continue

                t2_running = index_service.running_days.get(t2, set())
                hub_arrival_dt = s_dt + timedelta(days=leg1_days if t1_arr_min >= t1_dep_min else leg1_days + 1)
                if not is_train_running(t2_running, hub_arrival_dt.strftime("%Y-%m-%d"), x_stop2["day_no"]):
                    continue

                leg2_dur = _calc_duration_min(x_stop2["departure_time"], d_stop["arrival_time"], d_stop["day_no"] - x_stop2["day_no"])
                total_duration_min = leg1_dur + layover_min + leg2_dur

                leg1_dist = round(max(0.0, float(x_stop1.get("distance_km") or 0.0) - float(s_stop.get("distance_km") or 0.0)), 1)
                leg2_dist = round(max(0.0, float(d_stop.get("distance_km") or 0.0) - float(x_stop2.get("distance_km") or 0.0)), 1)
                total_distance_km = round(leg1_dist + leg2_dist, 1)

                sig = (t1, hub, t2)
                if sig in seen_sigs:
                    continue
                seen_sigs.add(sig)

                hub_info = index_service.stations.get(hub, {})
                t1_name = index_service.trains.get(t1, {}).get("train_name", f"Train {t1}")
                t2_name = index_service.trains.get(t2, {}).get("train_name", f"Train {t2}")

                journey = {
                    "mode": "CONNECTING",
                    "algorithm": algo_label,
                    "total_distance_km": total_distance_km,
                    "total_distance_formatted": f"{total_distance_km} km",
                    "total_duration_min": total_duration_min,
                    "total_duration_formatted": f"{total_duration_min // 60}h {total_duration_min % 60}m",
                    "waiting_min": layover_min,
                    "waiting_formatted": f"{layover_min // 60}h {layover_min % 60}m" if layover_min >= 60 else f"{layover_min}m",
                    "transfer_station": hub,
                    "transfer_station_name": hub_info.get("station_name", hub),
                    "leg_count": 2,
                    "leg1": {
                        "train_no": t1,
                        "train_name": t1_name,
                        "source": src,
                        "source_name": index_service.stations.get(src, {}).get("station_name", src),
                        "destination": hub,
                        "destination_name": hub_info.get("station_name", hub),
                        "departure_time": s_stop["departure_time"],
                        "arrival_time": x_stop1["arrival_time"],
                        "duration_min": leg1_dur,
                        "duration_formatted": f"{leg1_dur // 60}h {leg1_dur % 60}m",
                        "distance_km": leg1_dist,
                        "distance_formatted": f"{leg1_dist} km",
                    },
                    "leg2": {
                        "train_no": t2,
                        "train_name": t2_name,
                        "source": hub,
                        "source_name": hub_info.get("station_name", hub),
                        "destination": dst,
                        "destination_name": index_service.stations.get(dst, {}).get("station_name", dst),
                        "departure_time": x_stop2["departure_time"],
                        "arrival_time": d_stop["arrival_time"],
                        "duration_min": leg2_dur,
                        "duration_formatted": f"{leg2_dur // 60}h {leg2_dur % 60}m",
                        "distance_km": leg2_dist,
                        "distance_formatted": f"{leg2_dist} km",
                    },
                }

                counter += 1
                if algo_key == "bfs":
                    heap_key = (2, total_distance_km, total_duration_min, counter)
                elif algo_key == "dfs":
                    heap_key = (counter, total_distance_km, total_duration_min)
                else:
                    heap_key = (total_distance_km, total_duration_min, layover_min, counter)

                heapq.heappush(min_heap, (*heap_key, journey))

    ranked_results = []
    rank = 1
    while min_heap and len(ranked_results) < max_results:
        item = heapq.heappop(min_heap)[-1]
        item["rank"] = rank
        ranked_results.append(item)
        rank += 1

    return ranked_results


def search_travel_together(origins: List[str], destination: str, date_str: str, index_service) -> Dict[str, Any]:
    dst = destination.strip().upper()
    clean_origins = [o.strip().upper() for o in origins]

    if not index_service.stationExists(dst):
        return {"status": "NO_COMMON", "results": []}

    origin_train_sets = []
    for origin in clean_origins:
        if not index_service.stationExists(origin):
            return {"status": "NO_COMMON", "results": []}

        trains_for_origin = set()
        for item in index_service.station_trains.get(origin, []):
            t_no = item[0]
            d_stop = index_service.train_stop_map.get(t_no, {}).get(dst)
            s_stop = index_service.train_stop_map.get(t_no, {}).get(origin)
            if s_stop and d_stop and s_stop["stop_seq"] < d_stop["stop_seq"]:
                t_running = index_service.running_days.get(t_no, set())
                if is_train_running(t_running, date_str, s_stop["day_no"]):
                    trains_for_origin.add(t_no)
        origin_train_sets.append(trains_for_origin)

    if not origin_train_sets:
        return {"status": "NO_COMMON", "results": []}

    common_trains = origin_train_sets[0]
    for other_set in origin_train_sets[1:]:
        common_trains = common_trains.intersection(other_set)

    if not common_trains:
        return {"status": "NO_COMMON", "results": []}

    results = []
    dst_info = index_service.stations.get(dst, {})

    for t_no in common_trains:
        t_name = index_service.trains.get(t_no, {}).get("train_name", f"Train {t_no}")
        d_stop = index_service.train_stop_map[t_no][dst]

        boardings = []
        max_seq = -1
        joining_station_code = None
        joining_dep_time = None

        for origin in clean_origins:
            o_stop = index_service.train_stop_map[t_no][origin]
            o_info = index_service.stations.get(origin, {})
            seq = o_stop["stop_seq"]
            dur_m = _calc_duration_min(o_stop["departure_time"], d_stop["arrival_time"], d_stop["day_no"] - o_stop["day_no"])

            boardings.append({
                "origin": origin,
                "origin_name": o_info.get("station_name", origin),
                "stop_seq": seq,
                "departure_time": o_stop["departure_time"],
                "arrival_at_destination": d_stop["arrival_time"],
                "duration_min": dur_m,
                "duration_formatted": f"{dur_m // 60}h {dur_m % 60}m",
            })

            if seq > max_seq:
                max_seq = seq
                joining_station_code = origin
                joining_dep_time = o_stop["departure_time"]

        boardings.sort(key=lambda b: b["stop_seq"])
        joining_station_name = index_service.stations.get(joining_station_code, {}).get("station_name", joining_station_code)

        j_stop = index_service.train_stop_map[t_no][joining_station_code]
        together_dur = _calc_duration_min(j_stop["departure_time"], d_stop["arrival_time"], d_stop["day_no"] - j_stop["day_no"])

        results.append({
            "mode": "TOGETHER",
            "train_no": t_no,
            "train_name": t_name,
            "destination": dst,
            "destination_name": dst_info.get("station_name", dst),
            "destination_arrival_time": d_stop["arrival_time"],
            "joining_station": joining_station_code,
            "joining_station_name": joining_station_name,
            "joining_time": joining_dep_time,
            "together_duration_min": together_dur,
            "together_duration_formatted": f"{together_dur // 60}h {together_dur % 60}m",
            "boardings": boardings,
        })

    results.sort(key=lambda r: (r["joining_time"], r["together_duration_min"]))
    return {"status": "SUCCESS", "results": results}


def worker_process_main(task_queue, response_queue, worker_id: int):
    logging.info(f"Worker PID {os.getpid()} (Worker-{worker_id}) started and loading index...")
    from engines.e2_data_index import get_data_index_service
    index_service = get_data_index_service()

    while True:
        try:
            task = task_queue.get()
            if task is None or task.get("action") == "SHUTDOWN":
                logging.info(f"Worker PID {os.getpid()} received shutdown signal.")
                break

            task_id = task.get("task_id")
            task_type = task.get("task_type")
            params = task.get("params", {})

            if params.get("simulate_timeout"):
                sleep_dur = params.get("simulate_timeout_sec", 5.0)
                logging.warning(f"Worker PID {os.getpid()} simulating hung worker for {sleep_dur}s...")
                time.sleep(sleep_dur)

            t0 = time.perf_counter()
            response_data = None
            status = "SUCCESS"
            mode = "DIRECT"

            if task_type == "JOURNEY":
                src = params.get("source")
                dst = params.get("destination")
                dt = params.get("date")

                direct_res = search_direct(src, dst, dt, index_service)
                if direct_res:
                    response_data = direct_res
                    mode = "DIRECT"
                else:
                    connecting_res = search_connecting(src, dst, dt, index_service)
                    if connecting_res:
                        response_data = connecting_res
                        mode = "CONNECTING"
                    else:
                        response_data = []
                        mode = "NO_ROUTE"
                        status = "NO_ROUTE"

            elif task_type == "TOGETHER":
                origins = params.get("origins", [])
                dst = params.get("destination")
                dt = params.get("date")

                res_dict = search_travel_together(origins, dst, dt, index_service)
                response_data = res_dict.get("results", [])
                status = res_dict.get("status", "SUCCESS")
                mode = "TOGETHER"

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            response_queue.put({
                "task_id": task_id,
                "status": status,
                "mode": mode,
                "data": response_data,
                "elapsed_ms": elapsed_ms,
                "worker_pid": os.getpid(),
            })

        except Exception as e:
            logging.error(f"Worker PID {os.getpid()} exception during task execution: {e}", exc_info=True)
            response_queue.put({
                "task_id": task.get("task_id") if "task" in locals() else "unknown",
                "status": "ERROR",
                "error": str(e),
                "worker_pid": os.getpid(),
            })
