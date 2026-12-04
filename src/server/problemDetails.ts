import type { Response } from "express";
import type { ApiErrorCode, ProblemDetails } from "../api/contracts.ts";

const ERROR_BASE_URI = "https://logic-breach.dev/errors";

export function createProblemDetails(params: {
  status: number;
  code: ApiErrorCode;
  title: string;
  detail: string;
  instance: string;
  invalidParams?: Array<{ name: string; reason: string }>;
}): ProblemDetails {
  return {
    type: `${ERROR_BASE_URI}/${params.code.toLowerCase().replace(/_/g, "-")}`,
    title: params.title,
    status: params.status,
    detail: params.detail,
    instance: params.instance,
    code: params.code,
    invalidParams: params.invalidParams,
    timestamp: new Date().toISOString(),
  };
}

export function sendProblem(
  res: Response,
  params: {
    status: number;
    code: ApiErrorCode;
    title: string;
    detail: string;
    instance: string;
    invalidParams?: Array<{ name: string; reason: string }>;
  }
) {
  const body = createProblemDetails(params);
  res.setHeader("Content-Type", "application/problem+json");
  return res.status(params.status).json(body);
}
