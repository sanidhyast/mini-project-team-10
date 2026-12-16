import os
import json
import smtplib
import logging
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from typing import Dict, Any

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SMTP_CONFIG_FILE = os.path.join(BASE_DIR, "data", "smtp_config.json")

logging.basicConfig(level=logging.INFO, format="%(asctime)s [EMAIL-SERVICE] %(message)s")

def get_smtp_config() -> Dict[str, Any]:
    config = {
        "smtp_host": os.environ.get("SMTP_HOST", "smtp.gmail.com"),
        "smtp_port": int(os.environ.get("SMTP_PORT", 587)),
        "smtp_user": os.environ.get("SMTP_USER", ""),
        "smtp_password": os.environ.get("SMTP_PASSWORD", ""),
        "from_name": os.environ.get("SMTP_FROM_NAME", "RailSearch")
    }

    if os.path.exists(SMTP_CONFIG_FILE):
        try:
            with open(SMTP_CONFIG_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
                config.update(saved)
        except Exception as e:
            logging.error(f"Error reading SMTP config file: {e}")

    return config

def save_smtp_config(smtp_user: str, smtp_password: str, smtp_host: str = "smtp.gmail.com", smtp_port: int = 587) -> Dict[str, Any]:
    config = {
        "smtp_host": smtp_host.strip(),
        "smtp_port": int(smtp_port),
        "smtp_user": smtp_user.strip(),
        "smtp_password": smtp_password.strip(),
        "from_name": "RailSearch"
    }
    os.makedirs(os.path.dirname(SMTP_CONFIG_FILE), exist_ok=True)
    with open(SMTP_CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2)
    logging.info(f"Updated SMTP config for user: {smtp_user}")
    return {"status": "SUCCESS", "message": "SMTP configuration saved successfully."}

def send_otp_email(recipient_email: str, otp: str, full_name: str) -> Dict[str, Any]:
    config = get_smtp_config()
    smtp_user = config.get("smtp_user")
    smtp_pass = config.get("smtp_password")
    smtp_host = config.get("smtp_host", "smtp.gmail.com")
    smtp_port = config.get("smtp_port", 587)
    from_name = config.get("from_name", "RailSearch")

    logging.info(f"Initiating OTP verification for {recipient_email} (OTP: {otp})")

    if not smtp_user or not smtp_pass:
        logging.warning("SMTP credentials not configured. Returning local verification code.")
        return {
            "success": True,
            "simulated": True,
            "otp": otp,
            "message": f"SMTP credentials not set. Verification code: {otp}"
        }

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = f"RailSearch Verification Code: {otp}"
        msg["From"] = f"{from_name} <{smtp_user}>"
        msg["To"] = recipient_email

        text_body = (
            f"Hi {full_name},\n\n"
            f"Use this OTP to verify your RailSearch registration: {otp}\n"
            "This code is valid for 10 minutes.\n\n"
            "RailSearch Team"
        )

        html_body = (
            "<html><body>"
            f"<p>Hi {full_name},</p>"
            "<p>Use this verification code to finish creating an account on RailSearch:</p>"
            f"<p style='font-size: 24px; font-weight: bold; letter-spacing: 4px; color: #1e3a8a;'>{otp}</p>"
            "<p>The code expires in 10 minutes.</p>"
            "</body></html>"
        )
        msg.attach(MIMEText(text_body, "plain"))
        msg.attach(MIMEText(html_body, "html"))

        if smtp_port == 465:
            server = smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=10.0)
        else:
            server = smtplib.SMTP(smtp_host, smtp_port, timeout=10.0)
            server.ehlo()
            server.starttls()
            server.ehlo()

        server.login(smtp_user, smtp_pass)
        server.sendmail(smtp_user, [recipient_email], msg.as_string())
        server.quit()

        logging.info(f"Verification email successfully sent to {recipient_email}")
        return {
            "success": True,
            "simulated": False,
            "message": f"Verification code sent to {recipient_email}"
        }

    except Exception as e:
        logging.error(f"Failed to send email via SMTP: {e}")
        return {
            "success": True,
            "simulated": True,
            "otp": otp,
            "warning": f"SMTP dispatch failed ({str(e)}). Fallback OTP: {otp}"
        }
