# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# KDE's wallet as far as Electron uses it, for safe-linux.sh: kwalletd.py <5|6> <file it keeps> [no: the person says no].
import sys, os, json
from gi.repository import Gio, GLib
v, store, no = sys.argv[1], sys.argv[2], len(sys.argv) > 3
name, path = "org.kde.kwalletd" + v, "/modules/kwalletd" + v
xml='''<node><interface name="org.kde.KWallet">
<method name="isEnabled"><arg type="b" direction="out"/></method>
<method name="networkWallet"><arg type="s" direction="out"/></method>
<method name="open"><arg type="s" direction="in"/><arg type="x" direction="in"/><arg type="s" direction="in"/><arg type="i" direction="out"/></method>
<method name="hasFolder"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
<method name="createFolder"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
<method name="hasEntry"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
<method name="entryType"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="i" direction="out"/></method>
<method name="readPassword"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="writePassword"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="i" direction="out"/></method>
<method name="close"><arg type="i" direction="in"/><arg type="b" direction="in"/><arg type="s" direction="in"/><arg type="i" direction="out"/></method>
</interface></node>'''
W=json.load(open(store)) if os.path.exists(store) else {}
def call(c,s,p,i,m,a,inv):
    a=a.unpack(); print(m,a,flush=True); f=lambda: W.setdefault(a[1],{})
    r={'isEnabled':lambda:('(b)',True),'networkWallet':lambda:('(s)','kdewallet'),'open':lambda:('(i)',-1 if no else 7),'hasFolder':lambda:('(b)',a[1] in W),
     'createFolder':lambda:(f(),('(b)',True))[1],'hasEntry':lambda:('(b)',a[2] in W.get(a[1],{})),'entryType':lambda:('(i)',1 if a[2] in W.get(a[1],{}) else 0),
     'readPassword':lambda:('(s)',W.get(a[1],{}).get(a[2],'')),'writePassword':lambda:(f().__setitem__(a[2],a[3]),('(i)',0))[1],'close':lambda:('(i)',0)}[m]()
    json.dump(W,open(store,'w')); inv.return_value(GLib.Variant(r[0],(r[1],)))
def bus(c,n):
    c.register_object(path,Gio.DBusNodeInfo.new_for_xml(xml).interfaces[0],call,None,None)
Gio.bus_own_name(Gio.BusType.SESSION,name,0,bus,None,None); GLib.timeout_add_seconds(100,sys.exit); GLib.MainLoop().run()
