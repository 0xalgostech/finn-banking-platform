import { Router } from "express";
import { FeatureKeySchema, UpdateFeatureRequestSchema } from "@alignerr/contracts";
import type { FeatureService } from "../services/featureService.js";

export function createFeatureRoutes(featureService: FeatureService): Router {
  const router = Router();

  router.get("/", (req, res) => {
    const result = featureService.listFeatures(req.correlationId);
    res.json(result);
  });

  router.get("/:key", (req, res) => {
    const key = FeatureKeySchema.parse(req.params.key);
    const feature = featureService.getFeature(key);
    res.json({ feature });
  });

  router.patch("/:key", (req, res) => {
    const key = FeatureKeySchema.parse(req.params.key);
    const body = UpdateFeatureRequestSchema.parse(req.body);
    const feature = featureService.updateFeature(key, body, req.correlationId);
    res.json({ feature });
  });

  return router;
}
