import time
import uuid
import logging
import multiprocessing as mp
from datetime import datetime
from typing import Dict, List, Any, Optional, Tuple

logging.basicConfig(level=logging.INFO, format="%(asctime)s [E3-ORCHESTRATOR] %(message)s")

class SearchOrchestrator:
    def __init__(self, num_workers: int = 2, timeout_sec: float = 3.0):
        self.num_workers = num_workers
        self.timeout_sec = timeout_sec

        self.task_queue: Optional[mp.Queue] = None
        self.response_queue: Optional[mp.Queue] = None
        self.workers: Dict[int, mp.Process] = {}

        from engines.e2_data_index import get_data_index_service
        self.index_service = get_data_index_service()

        self._start_worker_pool()

    def _start_worker_pool(self):
        self.task_queue = mp.Queue()
        self.response_queue = mp.Queue()

        from engines.e1_route_compute import worker_process_main

        for i in range(self.num_workers):
            p = mp.Process(
                target=worker_process_main,
                args=(self.task_queue, self.response_queue, i + 1),
                daemon=True
            )
            p.start()
            self.workers[i + 1] = p
            logging.info(f"Spawned E1 Worker-{i + 1} with PID {p.pid}")

    def _respawn_all_workers(self):
        for w_id, proc in list(self.workers.items()):
            try:
                if proc.is_alive():
                    logging.warning(f"Terminating hung Worker-{w_id} (PID {proc.pid})...")
                    proc.terminate()
                    proc.join(timeout=0.2)
                    if proc.is_alive():
                        proc.kill()
            except Exception as e:
                logging.error(f"Error terminating worker {w_id}: {e}")

        self.workers.clear()
        self._start_worker_pool()
        logging.info("Supervisor successfully respawned clean worker pool with fresh IPC queues.")

    def validate_journey_request(self, source: Optional[str], destination: Optional[str], date_str: Optional[str]) -> Tuple[bool, Optional[str]]:
        if not source or not str(source).strip():
            return False, "Source station code is required."
        if not destination or not str(destination).strip():
            return False, "Destination station code is required."

        src = str(source).strip().upper()
        dst = str(destination).strip().upper()

        if src == dst:
            return False, f"Source and destination stations must be distinct. Got identical code '{src}'."

        if not date_str or not str(date_str).strip():
            return False, "Journey date is required (YYYY-MM-DD)."
        try:
            datetime.fromisoformat(str(date_str).strip())
        except ValueError:
            return False, f"Invalid date format '{date_str}'. Expected ISO format YYYY-MM-DD."

        if not self.index_service.stationExists(src):
            return False, f"Unknown station code '{src}'."
        if not self.index_service.stationExists(dst):
            return False, f"Unknown station code '{dst}'."

        return True, None

    def validate_travel_together_request(self, origins: Any, destination: Optional[str], date_str: Optional[str]) -> Tuple[bool, Optional[str]]:
        if not origins or not isinstance(origins, list):
            return False, "Origins must be a list containing at least 2 distinct station codes."
        if len(origins) < 2:
            return False, f"At least 2 distinct origins are required. Got {len(origins)}."

        clean_origins = [str(o).strip().upper() for o in origins]
        if len(set(clean_origins)) != len(clean_origins):
            return False, f"Duplicate origin stations are not allowed: {origins}"

        if not destination or not str(destination).strip():
            return False, "Destination station code is required."
        dst = str(destination).strip().upper()

        if dst in clean_origins:
            return False, f"Destination station '{dst}' cannot be among origin stations."

        if not date_str or not str(date_str).strip():
            return False, "Journey date is required (YYYY-MM-DD)."
        try:
            datetime.fromisoformat(str(date_str).strip())
        except ValueError:
            return False, f"Invalid date format '{date_str}'. Expected ISO format YYYY-MM-DD."

        for origin in clean_origins:
            if not self.index_service.stationExists(origin):
                return False, f"Unknown origin station code '{origin}'."
        if not self.index_service.stationExists(dst):
            return False, f"Unknown destination station code '{dst}'."

        return True, None

    def _state_summary(self, states: List[str]) -> Dict[str, Any]:
        return {
            "current_state": states[-1],
            "states_traversed": list(states),
            "total_states": len(states),
        }

    def _dispatch_and_wait(self, req_id: str, states: List[str], task_payload: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
        import queue
        self.task_queue.put(task_payload)
        t_start = time.perf_counter()

        while (time.perf_counter() - t_start) < self.timeout_sec:
            remaining = self.timeout_sec - (time.perf_counter() - t_start)
            if remaining <= 0:
                break
            try:
                resp = self.response_queue.get(timeout=min(0.1, remaining))
                if resp.get("task_id") == req_id:
                    return resp, None
                logging.info(f"Dropped stale response from previous task {resp.get('task_id')}")
            except queue.Empty:
                continue
            except Exception as e:
                logging.debug(f"Queue get exception: {e}")
                time.sleep(0.01)

        states.extend(["FAILED", "RESPONDED"])
        logging.error(f"[Watchdog] Task {req_id} timed out after {self.timeout_sec}s. Respawning worker pool...")
        self._respawn_all_workers()
        return None, {
            "status_code": 503,
            "status": "INTERNAL_ERROR",
            "message": f"Search worker timed out (> {self.timeout_sec}s) or hung. Worker process respawned by Watchdog supervisor.",
            "state_machine": self._state_summary(states)
        }

    def execute_journey_search(self, source: str, destination: str, date_str: str, simulate_timeout: bool = False) -> Dict[str, Any]:
        req_id = str(uuid.uuid4())
        states = ["RECEIVED", "VALIDATING"]

        is_valid, err_msg = self.validate_journey_request(source, destination, date_str)
        if not is_valid:
            states.extend(["REJECTED", "RESPONDED"])
            return {
                "status_code": 400,
                "status": "VALIDATION_ERROR",
                "message": err_msg,
                "state_machine": self._state_summary(states)
            }

        states.extend(["VALIDATED", "SEARCHING_DIRECT"])

        task_payload = {
            "task_id": req_id,
            "task_type": "JOURNEY",
            "params": {
                "source": source.strip().upper(),
                "destination": destination.strip().upper(),
                "date": date_str.strip(),
                "simulate_timeout": simulate_timeout,
                "simulate_timeout_sec": 4.0 if simulate_timeout else 0.0
            }
        }

        response, err_resp = self._dispatch_and_wait(req_id, states, task_payload)
        if err_resp is not None:
            return err_resp

        mode = response.get("mode", "DIRECT")
        if mode == "CONNECTING":
            states.append("SEARCHING_CONNECTING")

        if response.get("status") == "SUCCESS":
            states.append("COMPLETED")
        elif response.get("status") == "NO_ROUTE":
            states.append("NO_RESULT")
        else:
            states.append("FAILED")

        states.append("RESPONDED")

        return {
            "status_code": 200,
            "status": response.get("status"),
            "mode": mode,
            "data": response.get("data", []),
            "worker_pid": response.get("worker_pid"),
            "computation_ms": response.get("elapsed_ms", 0.0),
            "state_machine": self._state_summary(states)
        }

    def execute_travel_together_search(self, origins: List[str], destination: str, date_str: str, simulate_timeout: bool = False) -> Dict[str, Any]:
        req_id = str(uuid.uuid4())
        states = ["RECEIVED", "VALIDATING"]

        is_valid, err_msg = self.validate_travel_together_request(origins, destination, date_str)
        if not is_valid:
            states.extend(["REJECTED", "RESPONDED"])
            return {
                "status_code": 400,
                "status": "VALIDATION_ERROR",
                "message": err_msg,
                "state_machine": self._state_summary(states)
            }

        states.extend(["VALIDATED", "SEARCHING_TOGETHER"])

        clean_origins = [o.strip().upper() for o in origins]
        dst = destination.strip().upper()

        task_payload = {
            "task_id": req_id,
            "task_type": "TOGETHER",
            "params": {
                "origins": clean_origins,
                "destination": dst,
                "date": date_str.strip(),
                "simulate_timeout": simulate_timeout,
                "simulate_timeout_sec": 4.0 if simulate_timeout else 0.0
            }
        }

        response, err_resp = self._dispatch_and_wait(req_id, states, task_payload)
        if err_resp is not None:
            return err_resp

        if response.get("status") == "SUCCESS":
            states.append("COMPLETED")
        elif response.get("status") == "NO_COMMON":
            states.append("NO_RESULT")
        else:
            states.append("FAILED")

        states.append("RESPONDED")

        return {
            "status_code": 200,
            "status": response.get("status"),
            "mode": "TOGETHER",
            "data": response.get("data", []),
            "worker_pid": response.get("worker_pid"),
            "computation_ms": response.get("elapsed_ms", 0.0),
            "state_machine": self._state_summary(states)
        }

    def shutdown(self):
        logging.info("Shutting down E3 Orchestrator worker pool...")
        if self.task_queue:
            for _ in self.workers:
                self.task_queue.put({"action": "SHUTDOWN"})
        for pid, p in self.workers.items():
            if p.is_alive():
                p.terminate()

_orchestrator: Optional[SearchOrchestrator] = None

def get_orchestrator() -> Optional[SearchOrchestrator]:
    global _orchestrator
    if mp.current_process().name != "MainProcess":
        return None
    if _orchestrator is None:
        _orchestrator = SearchOrchestrator()
    return _orchestrator
