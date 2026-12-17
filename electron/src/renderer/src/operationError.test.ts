import {describe,it,expect} from 'vitest'
import {operationError,redactDiagnostic} from './operationError'
describe('multilingual error diagnostics',()=>{
 it('records actual Adobe version and script line rather than guessing compatibility',()=>{
  const value=operationError('General Photoshop error [NIVO_SCRIPT app=PS version=20.0.10 operation=scan line=181]','PS','scanning')
  expect(value.code).toBe('NIVO-PS-SCANNING-SCRIPT');expect(value.adobeVersion).toBe('20.0.10');expect(value.line).toBe('181')
 })
 it('explains modal prompts on timeouts and prioritizes unsafe restoration',()=>{
  expect(operationError('文字区域宽高必须大于零。','PS','preflight').code).toBe('NIVO-PS-PREFLIGHT-BOARD-BOUNDS')
  expect(operationError('timeout','PS','generating').guide.join('')).toContain('提示框')
  expect(operationError('字体恢复失败','PS','generating').code).toContain('RESTORE')
  expect(operationError('当前文档已切换','PS','generating').code).toContain('STALE')
  expect(operationError('401 鉴权失败','AI','translating').code).toContain('AI-AUTH')
 })
 it('redacts paths, tokens and COM script excerpts',()=>{
  const clean=redactDiagnostic('C:\\Users\\private\\work.psd\napi_key=very-secret\nBearer abcdefg\nsk-123456789abcdef\n-> var payload={secret:123}')
  for(const secret of ['private','very-secret','abcdefg','123456789abcdef','payload'])expect(clean).not.toContain(secret)
 })
})
