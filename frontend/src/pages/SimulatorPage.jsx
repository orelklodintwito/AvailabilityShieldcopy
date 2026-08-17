import AttackSimulator from "../components/AttackSimulator.jsx";

export default function SimulatorPage({
  simulation,
  adminToken,
  simulationError,
  slowHttp,
  onAdminTokenChange,
  onStartSimulation,
  onCancelSimulation
}) {
  return <AttackSimulator
    simulation={simulation}
    adminToken={adminToken}
    simulationError={simulationError}
    slowHttp={slowHttp}
    onAdminTokenChange={onAdminTokenChange}
    onStart={onStartSimulation}
    onCancel={onCancelSimulation}
  />;
}
