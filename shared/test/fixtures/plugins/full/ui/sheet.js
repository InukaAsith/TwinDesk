TwinDesk.onState((s) => { document.getElementById('out').textContent = 'seen ' + s.got.length; }); TwinDesk.call('go', { n: 9 });
