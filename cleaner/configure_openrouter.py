"""Create the dedicated cleaner credential once, outside the agent environment."""

import sys
from getpass import getpass

import boto3

from .openrouter import PARAMETER


def main():
    if not sys.stdin.isatty():
        raise SystemExit("Run in an interactive terminal to enter the key privately.")
    session = boto3.Session(profile_name="research-admin", region_name="us-east-1")
    ssm = session.client("ssm")
    key = getpass("Data Cleaner OpenRouter inference key (hidden): ").strip()
    if not key.startswith("sk-or-") or any(c.isspace() for c in key):
        raise SystemExit("Expected an OpenRouter key.")
    try:
        ssm.put_parameter(
            Name=PARAMETER, Value=key, Type="SecureString", Overwrite=False
        )
    except ssm.exceptions.ParameterAlreadyExists:
        raise SystemExit(
            "Parameter already exists. Rotate it in AWS Parameter Store."
        ) from None
    except Exception:  # noqa: BLE001 - never log credential-bearing request details
        raise SystemExit(
            "Parameter creation failed. Check AWS sign-in and SSM permissions."
        ) from None
    print("Stored the encrypted cleaner credential in us-east-1.")


if __name__ == "__main__":
    main()
