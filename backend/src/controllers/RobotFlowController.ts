import { Request, Response } from "express";
import {
  RobotFlowRefused,
  showRobotFlow,
  updateRobotFlow
} from "../services/RobotFlowService";

// Zap Komunick: "Robô" page, where the company builds the flow of the
// external robot (KOM-631).

export const show = async (req: Request, res: Response): Promise<Response> =>
  res.json(await showRobotFlow(req.user.companyId));

export const update = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    return res.json(await updateRobotFlow(req.user.companyId, req.body?.flow));
  } catch (err) {
    // the page shows where the flow breaks a rule
    if (err instanceof RobotFlowRefused) {
      return res.status(err.statusCode).json({
        error: err.message,
        path: err.issue.path,
        reason: err.issue.reason
      });
    }
    throw err;
  }
};
