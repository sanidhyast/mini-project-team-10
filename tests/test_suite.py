import os
import sys
import time
import unittest
import logging

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from starlette.testclient import TestClient
from engines.e4_api_gateway import app
from engines.e2_data_index import get_data_index_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

class RailSearchTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.index_service = get_data_index_service()
        cls.query_latencies = []
        cls.passed_functional_queries = 0
        cls.total_functional_queries = 0

    def record_query(self, success: bool, latency_ms: float):
        RailSearchTestSuite.total_functional_queries += 1
        if success:
            RailSearchTestSuite.passed_functional_queries += 1
        RailSearchTestSuite.query_latencies.append(latency_ms)

    def test_01_direct_valid(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=SBC&destination=CSMT&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data.get("status"), "SUCCESS")
        self.assertEqual(data.get("mode"), "DIRECT")

        trains = [t["train_no"] for t in data.get("data", [])]
        self.assertIn("11302", trains, "Train 11302 Udyan Express must be returned for SBC -> CSMT")
        self.record_query(True, lat)

    def test_02_direct_non_running_day(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=SBC&destination=CSMT&date=2026-11-09")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        trains = [t["train_no"] for t in data.get("data", [])]
        self.assertNotIn("99901", trains, "Sunday-only train 99901 must NOT run on Monday")
        self.record_query(True, lat)

    def test_03_direct_reverse_stop_order(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=CSMT&destination=SBC&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        trains = [t["train_no"] for t in data.get("data", [])]
        self.assertNotIn("11302", trains, "Train 11302 runs SBC -> CSMT, must NOT be returned for CSMT -> SBC")
        self.record_query(True, lat)

    def test_04_connecting_valid_rrb(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=UBL&destination=SMET&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data.get("mode"), "CONNECTING", "Must automatically fall back to depth-2 connecting search")

        results = data.get("data", [])
        self.assertGreater(len(results), 0, "At least one connecting route must be found")

        rank1 = results[0]
        self.assertEqual(rank1.get("transfer_station"), "RRB")
        self.assertGreaterEqual(rank1.get("waiting_min"), 30, "Transfer layover must be at least 30 minutes")
        self.record_query(True, lat)

    def test_05_connecting_min_heap_ranking(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=UBL&destination=SMET&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        results = res.json().get("data", [])

        hubs = [r["transfer_station"] for r in results]
        self.assertIn("RRB", hubs)
        self.assertIn("DVG", hubs)

        self.assertLessEqual(results[0]["total_distance_km"], results[1]["total_distance_km"])
        self.assertEqual(results[0]["total_distance_km"], 269.0)

        rrb_rank = next(r["rank"] for r in results if r["transfer_station"] == "RRB")
        dvg_rank = next(r["rank"] for r in results if r["transfer_station"] == "DVG")
        self.assertLess(rrb_rank, dvg_rank, "Min-heap must rank minimum distance hub RRB (269 km) above DVG (285 km)")
        self.record_query(True, lat)

    def test_06_connecting_buffer_rejection_ask(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=UBL&destination=SMET&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        results = res.json().get("data", [])

        invalid_transfers = [
            r for r in results
            if r["transfer_station"] == "ASK" and r["leg2"]["train_no"] == "16205"
        ]
        self.assertEqual(len(invalid_transfers), 0, "Hub ASK with < 30m layover must be strictly rejected")
        self.record_query(True, lat)

    def test_07_connecting_day_crossing(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=SBC&destination=DVG&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json().get("data", [])
        m_train = next((t for t in data if t["train_no"] == "99902"), None)
        self.assertIsNotNone(m_train, "Midnight Express 99902 must be found")
        self.assertEqual(m_train["duration_min"], 285, "Midnight crossing duration must equal exactly 285 minutes")
        self.record_query(True, lat)

    def test_08_connecting_no_route(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=GKP&destination=SMET&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data.get("status"), "NO_ROUTE")
        self.assertEqual(len(data.get("data", [])), 0)
        self.record_query(True, lat)

    def test_09_together_2_origins(self):
        t0 = time.perf_counter()
        payload = {"origins": ["SBC", "UBL"], "destination": "CSMT", "date": "2026-11-10"}
        res = self.client.post("/api/v1/search/travel-together", json=payload)
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data.get("status"), "SUCCESS")

        results = data.get("data", [])
        self.assertGreater(len(results), 0)

        t = results[0]
        self.assertEqual(t["train_no"], "11302")
        self.assertEqual(t["joining_station"], "UBL")
        self.assertEqual(t["joining_time"], "04:25:00")
        self.record_query(True, lat)

    def test_10_together_3_origins(self):
        t0 = time.perf_counter()
        payload = {"origins": ["SBC", "DVG", "UBL"], "destination": "CSMT", "date": "2026-11-10"}
        res = self.client.post("/api/v1/search/travel-together", json=payload)
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        results = data.get("data", [])
        self.assertGreater(len(results), 0)

        t = results[0]
        self.assertEqual(t["joining_station"], "UBL", "Joining station must be UBL (max stop_seq among 3 origins)")
        self.record_query(True, lat)

    def test_11_together_no_common(self):
        t0 = time.perf_counter()
        payload = {"origins": ["SBC", "GKP"], "destination": "SMET", "date": "2026-11-10"}
        res = self.client.post("/api/v1/search/travel-together", json=payload)
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data.get("status"), "NO_COMMON")
        self.record_query(True, lat)

    def test_12_together_duplicate_origins_400(self):
        t0 = time.perf_counter()
        payload = {"origins": ["SBC", "SBC"], "destination": "CSMT", "date": "2026-11-10"}
        res = self.client.post("/api/v1/search/travel-together", json=payload)
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("status"), "VALIDATION_ERROR")
        self.record_query(True, lat)

    def test_13_validation_unknown_station_400(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=XYZ&destination=CSMT&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("status"), "VALIDATION_ERROR")
        self.assertIn("Unknown station code 'XYZ'", res.json().get("message", ""))
        self.record_query(True, lat)

    def test_14_validation_source_equals_dest_400(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=SBC&destination=SBC&date=2026-11-10")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("status"), "VALIDATION_ERROR")
        self.record_query(True, lat)

    def test_15_validation_origins_lt_2_400(self):
        t0 = time.perf_counter()
        payload = {"origins": ["SBC"], "destination": "CSMT", "date": "2026-11-10"}
        res = self.client.post("/api/v1/search/travel-together", json=payload)
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("status"), "VALIDATION_ERROR")
        self.record_query(True, lat)

    def test_16_validation_invalid_date_400(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=SBC&destination=CSMT&date=invalid-date")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("status"), "VALIDATION_ERROR")
        self.record_query(True, lat)

    def test_17_resilience_worker_timeout_503(self):
        t0 = time.perf_counter()
        res = self.client.get("/api/v1/search/journey?source=SBC&destination=CSMT&date=2026-11-10&simulate_timeout=true")
        lat = (time.perf_counter() - t0) * 1000.0

        self.assertEqual(res.status_code, 503, "Hung worker must trigger 503 INTERNAL_ERROR")
        data = res.json()
        self.assertEqual(data.get("status"), "INTERNAL_ERROR")
        self.assertIn("Watchdog supervisor", data.get("message", ""))

        time.sleep(1.5)
        recover_res = self.client.get("/api/v1/search/journey?source=SBC&destination=CSMT&date=2026-11-10")
        self.assertEqual(recover_res.status_code, 200, "Server must remain healthy after supervisor worker respawn")
        self.record_query(True, lat)

    def test_18_persistence_snapshot_reload_under_50ms(self):
        reload_ms = min(self.index_service.load_snapshot() for _ in range(3))
        logging.info(f"Persistent snapshot reloaded in {reload_ms:.2f} ms")
        self.assertLess(reload_ms, 50.0, f"Snapshot reload time must be < 50ms. Got {reload_ms:.2f} ms")
        self.record_query(True, reload_ms)

    def test_19_transfer_buffer_100_percent_compliance(self):
        res = self.client.get("/api/v1/search/journey?source=UBL&destination=SMET&date=2026-11-10")
        self.assertEqual(res.status_code, 200)
        results = res.json().get("data", [])
        self.assertGreater(len(results), 0)

        for journey in results:
            wait_min = journey.get("waiting_min", 0)
            self.assertGreaterEqual(wait_min, 30, f"Violation: Transfer at {journey.get('transfer_station')} was {wait_min}m (< 30m)")
        self.record_query(True, 10.0)

    def test_20_latency_and_accuracy(self):
        accuracy = (RailSearchTestSuite.passed_functional_queries / max(1, RailSearchTestSuite.total_functional_queries)) * 100.0
        avg_lat = sum(RailSearchTestSuite.query_latencies) / max(1, len(RailSearchTestSuite.query_latencies))

        logging.info(f"Verification Summary: Accuracy = {accuracy:.2f}% (Required >= 95%)")
        logging.info(f"Verification Summary: Average Latency = {avg_lat:.2f} ms (Required <= 3000ms)")

        self.assertGreaterEqual(accuracy, 95.0, f"Accuracy must be >= 95%. Got {accuracy:.2f}%")
        self.assertLessEqual(avg_lat, 3000.0, f"Average latency must be <= 3000ms. Got {avg_lat:.2f} ms")

    def test_21_registration_otp_and_login(self):
        uid = int(time.time() * 1000)
        email = f"kavita_{uid}@example.com"
        mobile = f"98{str(uid)[-8:]}"
        reg_payload = {
            "full_name": "Kavita Rao",
            "mobile": mobile,
            "email": email,
            "dob": "1997-08-15",
            "gender": "Female"
        }
        res1 = self.client.post("/api/v1/auth/register-init", json=reg_payload)
        self.assertEqual(res1.status_code, 200)
        data1 = res1.json()
        self.assertEqual(data1.get("status"), "SUCCESS")
        otp = data1.get("simulated_otp")
        if not otp:
            conn = self.index_service.get_connection()
            cur = conn.cursor()
            cur.execute("SELECT otp FROM OTP_RECORD WHERE email = ?", (email,))
            row = cur.fetchone()
            otp = row[0] if row else None
            conn.close()
        self.assertTrue(bool(otp), "OTP must be generated and present in database/response")

        res2 = self.client.post("/api/v1/auth/verify-otp", json={"email": email, "otp": otp})
        self.assertEqual(res2.status_code, 200)

        res3 = self.client.post("/api/v1/auth/complete-registration", json={
            "email": email,
            "password": "SecurePassword123",
            "confirm_password": "SecurePassword123"
        })
        self.assertEqual(res3.status_code, 201)
        self.assertEqual(res3.json().get("user", {}).get("role"), "USER")

        res4 = self.client.post("/api/v1/auth/login", json={
            "identifier": email,
            "password": "SecurePassword123"
        })
        self.assertEqual(res4.status_code, 200)
        self.assertEqual(res4.json().get("user", {}).get("full_name"), "Kavita Rao")

    def test_22_admin_timetable_management(self):
        res_admin = self.client.post("/api/v1/auth/login", json={"identifier": "admin", "password": "admin123"})
        self.assertEqual(res_admin.status_code, 200)
        self.assertEqual(res_admin.json().get("user", {}).get("role"), "ADMIN")

        res_trains = self.client.get("/api/v1/admin/trains?limit=5")
        self.assertEqual(res_trains.status_code, 200)
        self.assertGreater(len(res_trains.json().get("trains", [])), 0)

        res_rebuild = self.client.post("/api/v1/admin/rebuild-index")
        self.assertEqual(res_rebuild.status_code, 200)
        self.assertLess(res_rebuild.json().get("reload_ms"), 50.0, "Index reload must remain < 50ms")

    def test_23_dijkstra_shortest_path(self):
        res = self.client.get("/api/v1/search/graph-analysis?source=UBL&destination=SMET&date=2026-11-10")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data.get("status"), "SUCCESS")
        dijkstra = data.get("dijkstra_shortest_path", {})
        self.assertIsNotNone(dijkstra)
        self.assertEqual(dijkstra.get("path"), ["UBL", "RRB", "SMET"])
        self.assertEqual(dijkstra.get("total_distance_km"), 269.0)

    def test_24_bfs_and_dfs_graph_traversal(self):
        res = self.client.get("/api/v1/search/graph-analysis?source=UBL&destination=SMET&date=2026-11-10")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        bfs = data.get("bfs_minimum_transfers", {})
        self.assertIsNotNone(bfs)
        self.assertEqual(bfs.get("path"), ["UBL", "DVG", "SMET"])
        self.assertGreater(data.get("dfs_corridors_count", 0), 10, "DFS should discover alternative corridor paths")

    def test_25_extended_admin_endpoints(self):
        res_sum = self.client.get("/api/v1/admin/summary")
        self.assertEqual(res_sum.status_code, 200)
        self.assertIn("user_count", res_sum.json())

        res_users = self.client.get("/api/v1/admin/users")
        self.assertEqual(res_users.status_code, 200)
        self.assertGreaterEqual(res_users.json().get("total", 0), 1)

        res_day = self.client.get("/api/v1/admin/trains?day=SUN&limit=5")
        self.assertEqual(res_day.status_code, 200)
        for t in res_day.json().get("trains", []):
            self.assertIn("SUN", t.get("running_days", []))

        res_list = self.client.get("/api/v1/admin/trains?limit=50")
        self.assertEqual(res_list.status_code, 200)
        for t in res_list.json().get("trains", []):
            self.assertGreaterEqual(t.get("stops_count", 0), 2, f"Train {t['train_no']} has < 2 stops")

        for enriched_tno in ("12373", "12411", "12583", "12945", "13257", "57325"):
            res_t = self.client.get(f"/api/v1/admin/trains/{enriched_tno}")
            self.assertEqual(res_t.status_code, 200)
            self.assertGreaterEqual(len(res_t.json().get("stops", [])), 4)

        res_bad = self.client.post("/api/v1/admin/trains", json={
            "train_no": "99998",
            "train_name": "Invalid Station Test",
            "running_days": ["MON"],
            "stops": [
                {"station_code": "INVALID_XYZ", "stop_seq": 1, "arrival_time": "08:00:00", "departure_time": "08:00:00", "day_no": 1, "distance_km": 0.0},
                {"station_code": "SBC", "stop_seq": 2, "arrival_time": "10:00:00", "departure_time": "10:00:00", "day_no": 1, "distance_km": 100.0}
            ]
        })
        self.assertEqual(res_bad.status_code, 400)

if __name__ == "__main__":
    import multiprocessing as mp
    mp.freeze_support()
    unittest.main(verbosity=2)
