import {bindStagedToolkitReview} from './windows-toolkit-staged-review.mjs';
try{
 if(process.platform!=='win32'||process.argv.length!==2)throw Error('Native staged toolkit review required.');
 const chunks=[];let size=0;
 for await(const chunk of process.stdin){size+=chunk.length;if(size>32768)throw Error('Oversized review evidence.');chunks.push(chunk);}
 const evidence=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''));
 console.log(JSON.stringify(bindStagedToolkitReview(evidence)));
}catch{console.error('ARS_STAGED_TOOLKIT_REVIEW_BLOCKED');process.exitCode=1;}
