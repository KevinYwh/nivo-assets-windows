import {expect,it,vi} from "vitest"
import {defaultBrandTranslationRules} from "../shared/brandTranslation"
import {fetchBrandRulesRelease} from "./brandRulesFeed"

const url="https://example.test/brand-rules.json"
it("downloads a validated release without redirect or upload",async()=>{
  const rules=defaultBrandTranslationRules()
  const request=vi.fn<typeof fetch>(async()=>Response.json({schemaVersion:1,version:"2026-11-11.1",rules}))
  await expect(fetchBrandRulesRelease(url,request)).resolves.toEqual({version:"2026-11-11.1",rules})
  expect(request.mock.calls[0][1]).toMatchObject({redirect:"error"})
  expect(request.mock.calls[0][1]?.body).toBeUndefined()
})
it("rejects insecure URLs, oversized responses and invalid rules",async()=>{
  const request=vi.fn<typeof fetch>(async()=>new Response("x".repeat(48_001)))
  await expect(fetchBrandRulesRelease("http://example.test/feed",request)).rejects.toThrow("HTTPS")
  expect(request).not.toHaveBeenCalled()
  await expect(fetchBrandRulesRelease(url,request)).rejects.toThrow("过大")
  await expect(fetchBrandRulesRelease(url,async()=>Response.json({schemaVersion:1,version:"v1",rules:{}}))).rejects.toThrow()
})
