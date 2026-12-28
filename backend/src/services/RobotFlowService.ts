import Company from "../models/Company";
import Queue from "../models/Queue";
import AppError from "../errors/AppError";
import {
  parseRobotFlow,
  RobotFlow,
  RobotFlowIssue,
  ROBOT_FLOW_FORMATS,
  ROBOT_FLOW_KINDS,
  ROBOT_FLOW_LIMITS
} from "../helpers/RobotFlowRules";

// Zap Komunick: the flow of the external robot of the company (KOM-631;
// docs/specs/fluxo-do-robo.md). The rules are in helpers/RobotFlowRules.ts.

/** The flow was refused: the answer says where and why. */
export class RobotFlowRefused extends AppError {
  constructor(public issue: RobotFlowIssue) {
    super("ERR_ROBOT_FLOW_INVALID", 400);
  }
}

const sectorsOf = async (
  companyId: number
): Promise<{ id: number; name: string }[]> => {
  const queues = await Queue.findAll({
    where: { companyId },
    attributes: ["id", "name"],
    order: [["name", "ASC"]]
  });
  return queues.map(queue => ({ id: queue.id, name: queue.name }));
};

export interface RobotFlowView {
  flow: RobotFlow | null;
  sectors: { id: number; name: string }[];
  limits: typeof ROBOT_FLOW_LIMITS;
  formats: readonly string[];
  kinds: readonly string[];
}

const view = (
  flow: RobotFlow | null,
  sectors: { id: number; name: string }[]
): RobotFlowView => ({
  flow,
  sectors,
  limits: ROBOT_FLOW_LIMITS,
  formats: ROBOT_FLOW_FORMATS,
  kinds: ROBOT_FLOW_KINDS
});

export const showRobotFlow = async (
  companyId: number
): Promise<RobotFlowView> => {
  const company = await Company.findByPk(companyId, {
    attributes: ["id", "robotFlow"]
  });
  if (!company) throw new AppError("ERR_NO_COMPANY_FOUND", 404);
  return view(company.robotFlow || null, await sectorsOf(companyId));
};

/** Saves the flow; null takes it away and the robot goes back to its own. */
export const updateRobotFlow = async (
  companyId: number,
  value: unknown
): Promise<RobotFlowView> => {
  const company = await Company.findByPk(companyId, {
    attributes: ["id", "robotFlow"]
  });
  if (!company) throw new AppError("ERR_NO_COMPANY_FOUND", 404);
  const sectors = await sectorsOf(companyId);
  const parsed = parseRobotFlow(
    value,
    sectors.map(sector => sector.name)
  );
  if (parsed.issue) throw new RobotFlowRefused(parsed.issue);
  await company.update({ robotFlow: parsed.flow });
  return view(parsed.flow, sectors);
};
