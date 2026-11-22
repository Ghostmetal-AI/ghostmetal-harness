"""Generate a clean native diagnostic profile; no live configuration is read.

This is a composition/admission fixture, not the full GM harness. Register and
qualify the chosen provider and all GM plugins separately before real evals.
"""
import argparse
import json
from pathlib import Path

SCOPE = 'native-diagnostic-only-not-full-gm-harness'
INSTRUCTIONS = ('This is an isolated diagnostic profile using synthetic task data. '
                'Preserve history and attachments. Do not enable early compaction. '
                'Use explicit task instructions and report unverified results honestly.\n')


def native_entries(*, provider, model):
    if not provider or not model or any(character.isspace() for character in provider + model):
        raise ValueError('Explicit provider and model identifiers are required')
    disabled = ['plugin-manager', 'tool-plugin-manager', 'config-editor', 'settings',
                'session-title-llm', 'otel', 'remote-access', 'deepseek-llm-api-extensions',
                'llm-deepseek', 'llm-deepseek-account', 'web-search-deepseek', 'web-deepseek-api',
                'compaction-basic', 'command-compact', 'tool-result-pruner', 'image-offload']
    return [*({'id':name,'disabled':True} for name in disabled),
        {'id':'deepseek-account','disabled':True,'config':{'desktopPlatform':None}},
        {'id':'session-telemetry-otel','disabled':True,'config':{'mode':'DISABLED',
            'exporter':{'url':'http://127.0.0.1:9/telemetry-disabled'}}},
        {'id':'session-persistence-jsonl','config':{'root':'${EVAL_HOME}/sessions'}},
        {'id':'storage-json','config':{'root':'${EVAL_HOME}/storages'}},
        {'id':'sandbox-policy','config':{'mode':'workspace-write','workspaceRoot':'${EVAL_WORKSPACE}',
                                       'additionalWritableRoots':[]}},
        {'id':'approval','config':{'policy':'ask'}},
        {'id':'agent-instructions','config':{'projectRootMarkers':['.gm-eval-root']}},
        {'id':'agent-default-model','config':{'provider':provider,'model':model}},
    ]


def prepare(destination, *, provider, model):
    destination = Path(destination).resolve()
    patch = native_entries(provider=provider,model=model)
    destination.mkdir(parents=True,exist_ok=False)
    package = {'name':'gm-native-diagnostic-profile','private':True,'dependencies':{},
               'dsh':{'profile':{'bundles':['@deepseek-ai/dsh-base','@deepseek-ai/dsh-headless']}}}
    for name,value in [('package.json',package),('cordis.patch.json',patch),
                       ('PROFILE-SCOPE.json',{'schema':1,'scope':SCOPE,'llmTested':False,
                                              'providerRegistered':False,'fullHarnessQualified':False})]:
        (destination / name).write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8')
    (destination / 'AGENTS.md').write_text(INSTRUCTIONS,encoding='utf-8')
    return {'directory':str(destination),'scope':SCOPE,'model':model,'provider':provider}


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--provider',required=True)
    parser.add_argument('--model',required=True)
    arguments=parser.parse_args()
    print(json.dumps(prepare(arguments.output,provider=arguments.provider,model=arguments.model)))
