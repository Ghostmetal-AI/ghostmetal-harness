import { auditDocument } from './index.mjs';
// A read-only smoke audit of an explicitly selected real document.
const report=await auditDocument(process.argv[2],{outputDir:process.argv[3],render:true,requireNotes:true,maxRenderPages:200});
console.log(JSON.stringify({path:report.path,format:report.format,metadata:report.metadata,verdict:report.verdict,sourcePreserved:report.sourcePreserved,renderedPageCount:report.renderedPageCount,issueCounts:report.issues.reduce((out,i)=>(out[i.code]=(out[i.code]??0)+1,out),{}),reportPath:report.reportPath},null,2));
