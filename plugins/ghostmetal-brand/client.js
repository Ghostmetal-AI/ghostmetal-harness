window.__ModuleLoader__.load({
  id: 'dsh-plugin-ghostmetal-brand',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const mark = (props = {}) => h('img', {src:"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MTIgNTEyIiB3aWR0aD0iNTEyIiBoZWlnaHQ9IjUxMiI+CiAgPGRlZnM+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImciIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjOEZEM0ZGIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzVGRTNFOCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CiAgPHJlY3Qgd2lkdGg9IjUxMiIgaGVpZ2h0PSI1MTIiIHJ4PSI5NiIgZmlsbD0iIzBhMGUxMiIvPgogIDxyZWN0IHg9IjQwIiB5PSI0MCIgd2lkdGg9IjQzMiIgaGVpZ2h0PSI0MzIiIHJ4PSI3MiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJ1cmwoI2cpIiBzdHJva2Utd2lkdGg9IjEwIiBvcGFjaXR5PSIwLjM1Ii8+CiAgPHBhdGggZD0iTTE1MCAxOTAgTDIxNSAyNTYgTDE1MCAzMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0idXJsKCNnKSIgc3Ryb2tlLXdpZHRoPSIzNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHJlY3QgeD0iMjUwIiB5PSIzMDAiIHdpZHRoPSIxMjAiIGhlaWdodD0iMzAiIHJ4PSIxNSIgZmlsbD0idXJsKCNnKSIvPgo8L3N2Zz4K", width:props.size || 30, height:props.size || 30, alt:'GhostMetal', style:{flexShrink:0}});
    const name = () => h('span', {style:{fontSize:16,fontWeight:650,letterSpacing:'.055em',fontFamily:'Consolas, monospace'}}, 'GHOST', h('span', {style:{color:'#8fd3ff'}}, 'METAL'));
    const hero = () => mark({size:72});
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.inject('sidebar.brand.name', function* () {
          yield ctx.slots.register({name:'sidebar.brand.mark', priority:-10}, mark);
          yield ctx.slots.register({name:'sidebar.brand.name', priority:-10}, name);
        }));
        ctx.slots.inject('conversation.hero.brand.mark', function* () {
          yield ctx.slots.register({name:'conversation.hero.brand.mark', priority:-10}, hero);
        });
      },
    };
  },
});
