TwinDesk.onMessage((m) => TwinDesk.send('heard ' + m)); TwinDesk.send('up'); fetch('https://192.0.2.1/').then(() => TwinDesk.send('network'), () => TwinDesk.send('no network'));
