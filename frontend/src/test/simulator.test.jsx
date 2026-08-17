import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AttackSimulator from "../components/AttackSimulator.jsx";

describe("AttackSimulator", () => {
  it("shows the six required scenarios and documents local Slowloris execution", () => {
    render(<AttackSimulator
      simulation={{ status: "idle" }}
      adminToken=""
      simulationError=""
      slowHttp={{ activeConnections: 0, totalClosed: 0, totalDetected: 0, byIp: {} }}
      onAdminTokenChange={vi.fn()}
      onStart={vi.fn()}
      onCancel={vi.fn()}
    />);

    ["Normal Traffic", "SYN Flood", "HTTP Flood", "Slowloris", "Endpoint Abuse", "Critical Load"].forEach((label) => {
      expect(screen.getByText(label)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Slowloris"));
    expect(screen.getByText("npm run sim:slowloris")).toBeInTheDocument();
    expect(screen.getByText("Slow HTTP telemetry")).toBeInTheDocument();
  });
});
