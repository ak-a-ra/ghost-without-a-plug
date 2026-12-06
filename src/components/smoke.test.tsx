// @vitest-environment jsdom
import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

it("renders a basic React component into jsdom (Termux render stack smoke)", () => {
  render(<div data-testid="smoke">render stack ok</div>);
  expect(screen.getByTestId("smoke").textContent).toBe("render stack ok");
});
