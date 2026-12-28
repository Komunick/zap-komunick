import express from "express";
import isAdmin from "../middleware/isAdmin";
import isAuth from "../middleware/isAuth";
import * as RobotFlowController from "../controllers/RobotFlowController";

// Zap Komunick: flow of the external robot, built by the administrator of the
// company (KOM-631; docs/specs/fluxo-do-robo.md).
const robotFlowRoutes = express.Router();

robotFlowRoutes.get("/robot-flow", isAuth, isAdmin, RobotFlowController.show);
robotFlowRoutes.put("/robot-flow", isAuth, isAdmin, RobotFlowController.update);

export default robotFlowRoutes;
