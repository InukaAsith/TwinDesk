// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// UI Automation for the plugins (capability `accessibility`, shared/plugin-ui.js): a window's controls as the
// app describes them (role, name, automation id, bounds in physical px, state, what can be done with each),
// the control at a point, and doing what a control offers (press, toggle, expand, select, set a value,
// focus) without moving the pointer.
//   uiaTree {wid (0: the window in front), depth, max} -> {wid, elements: [{rid, role, name, aid, cls, x, y,
//            w, h, enabled, focused, focusable, offscreen, password, actions, value?, toggled?, expanded?,
//            selected?, parent, depth}], truncated}       (breadth first; parent: an index in the list, -1 the root)
//   uiaAt {x, y} -> {element, path: [{role, name}]}     (path: its ancestors, nearest first)
//   uiaAct {rid, action, value?} -> {element}           (as it is after; action: invoke | toggle | expand |
//            collapse | select | set_value | focus | scroll_into_view)
// rid: the element's runtime id ("42.1234.4.17"). uiaAct takes only an element this helper read (uiaTree or
// uiaAt) and that still exists: nothing is done to a control nobody saw. A password box's value is never read.
using System;
using System.Collections.Generic;
using System.Windows.Automation;

namespace MacShare
{
    static class Uia
    {
        const int KNOWN_MAX = 20000;
        static readonly object gate = new object();
        static readonly Dictionary<string, AutomationElement> known = new Dictionary<string, AutomationElement>();

        static string Rid(AutomationElement el)
        {
            int[] r = el.GetRuntimeId();
            string[] s = new string[r.Length];
            for (int i = 0; i < r.Length; i++) s[i] = r[i].ToString();
            return string.Join(".", s);
        }

        static void Remember(string rid, AutomationElement el)
        {
            lock (gate)
            {
                if (known.Count >= KNOWN_MAX) known.Clear();
                known[rid] = el;
            }
        }

        static string Clip(string s, int max)
        {
            s = s ?? "";
            return s.Length > max ? s.Substring(0, max) : s;
        }

        // What the plugins get for one element.
        static Dictionary<string, object> Describe(AutomationElement el)
        {
            AutomationElement.AutomationElementInformation i = el.Current;
            Dictionary<string, object> d = new Dictionary<string, object>();
            string rid = Rid(el);
            Remember(rid, el);
            d["rid"] = rid;
            d["role"] = i.ControlType != null ? i.ControlType.ProgrammaticName.Replace("ControlType.", "") : "";
            d["name"] = Clip(i.Name, 300);
            d["aid"] = Clip(i.AutomationId, 120);
            d["cls"] = Clip(i.ClassName, 120);
            System.Windows.Rect r = i.BoundingRectangle;
            if (!r.IsEmpty && !double.IsInfinity(r.X))
            {
                d["x"] = (int)Math.Round(r.X); d["y"] = (int)Math.Round(r.Y);
                d["w"] = (int)Math.Round(r.Width); d["h"] = (int)Math.Round(r.Height);
            }
            d["enabled"] = i.IsEnabled;
            d["focused"] = i.HasKeyboardFocus;
            d["focusable"] = i.IsKeyboardFocusable;
            d["offscreen"] = i.IsOffscreen;
            d["password"] = i.IsPassword;
            List<object> acts = new List<object>();
            object p;
            if (el.TryGetCurrentPattern(InvokePattern.Pattern, out p)) acts.Add("invoke");
            if (el.TryGetCurrentPattern(TogglePattern.Pattern, out p))
            {
                acts.Add("toggle");
                d["toggled"] = ((TogglePattern)p).Current.ToggleState.ToString().ToLowerInvariant();
            }
            if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p))
            {
                ExpandCollapseState st = ((ExpandCollapsePattern)p).Current.ExpandCollapseState;
                if (st != ExpandCollapseState.LeafNode) { acts.Add("expand"); acts.Add("collapse"); }
                d["expanded"] = st == ExpandCollapseState.Expanded || st == ExpandCollapseState.PartiallyExpanded;
            }
            if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p))
            {
                acts.Add("select");
                d["selected"] = ((SelectionItemPattern)p).Current.IsSelected;
            }
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p))
            {
                ValuePattern vp = (ValuePattern)p;
                if (!vp.Current.IsReadOnly) acts.Add("set_value");
                if (!i.IsPassword) d["value"] = Clip(vp.Current.Value, 500);
            }
            if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out p)) acts.Add("scroll_into_view");
            if (i.IsKeyboardFocusable) acts.Add("focus");
            d["actions"] = acts;
            return d;
        }

        public static void Tree(Dictionary<string, object> c, Dictionary<string, object> reply)
        {
            IntPtr h = new IntPtr((long)Json.Num(c, "wid", 0));
            if (h == IntPtr.Zero) h = Native.GetForegroundWindow();
            if (h == IntPtr.Zero) throw new Exception("no window");
            int maxDepth = Math.Max(1, Math.Min(30, (int)Json.Num(c, "depth", 12)));
            int max = Math.Max(1, Math.Min(3000, (int)Json.Num(c, "max", 800)));
            AutomationElement root = AutomationElement.FromHandle(h);
            TreeWalker w = TreeWalker.ControlViewWalker;
            List<object> list = new List<object>();
            Queue<object[]> q = new Queue<object[]>(); // {element, depth, parent index}
            q.Enqueue(new object[] { root, 0, -1 });
            while (q.Count > 0 && list.Count < max)
            {
                object[] e = q.Dequeue();
                AutomationElement el = (AutomationElement)e[0];
                int depth = (int)e[1];
                Dictionary<string, object> d;
                try { d = Describe(el); } catch (Exception) { continue; } // gone meanwhile
                d["parent"] = e[2];
                d["depth"] = depth;
                int index = list.Count;
                list.Add(d);
                if (depth >= maxDepth) continue;
                AutomationElement child = null;
                try { child = w.GetFirstChild(el); } catch (Exception) { }
                while (child != null)
                {
                    q.Enqueue(new object[] { child, depth + 1, index });
                    try { child = w.GetNextSibling(child); } catch (Exception) { child = null; }
                }
            }
            reply["wid"] = h.ToInt64();
            reply["elements"] = list;
            reply["truncated"] = q.Count > 0;
        }

        public static void At(Dictionary<string, object> c, Dictionary<string, object> reply)
        {
            AutomationElement el = AutomationElement.FromPoint(new System.Windows.Point(Json.Num(c, "x", 0), Json.Num(c, "y", 0)));
            if (el == null) throw new Exception("nothing there");
            reply["element"] = Describe(el);
            List<object> path = new List<object>();
            TreeWalker w = TreeWalker.ControlViewWalker;
            AutomationElement up = null;
            try { up = w.GetParent(el); } catch (Exception) { }
            while (up != null && path.Count < 12 && up != AutomationElement.RootElement)
            {
                Dictionary<string, object> a = new Dictionary<string, object>();
                try
                {
                    a["role"] = up.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
                    a["name"] = Clip(up.Current.Name, 120);
                    a["handle"] = up.Current.NativeWindowHandle;
                }
                catch (Exception) { break; }
                path.Add(a);
                try { up = w.GetParent(up); } catch (Exception) { up = null; }
            }
            reply["path"] = path;
        }

        public static void Act(Dictionary<string, object> c, Dictionary<string, object> reply)
        {
            string rid = Json.Str(c, "rid", "");
            AutomationElement el;
            lock (gate) { known.TryGetValue(rid, out el); }
            if (el == null) throw new Exception("stale: read the window again");
            string action = Json.Str(c, "action", "");
            object p;
            try
            {
                switch (action)
                {
                    case "invoke":
                        if (!el.TryGetCurrentPattern(InvokePattern.Pattern, out p)) throw new Exception("it can't be invoked");
                        ((InvokePattern)p).Invoke();
                        break;
                    case "toggle":
                        if (!el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) throw new Exception("it can't be toggled");
                        ((TogglePattern)p).Toggle();
                        break;
                    case "expand":
                    case "collapse":
                        if (!el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) throw new Exception("it can't be expanded");
                        if (action == "expand") ((ExpandCollapsePattern)p).Expand(); else ((ExpandCollapsePattern)p).Collapse();
                        break;
                    case "select":
                        if (!el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) throw new Exception("it can't be selected");
                        ((SelectionItemPattern)p).Select();
                        break;
                    case "set_value":
                        if (!el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) throw new Exception("it has no value to set");
                        ((ValuePattern)p).SetValue(Json.Str(c, "value", ""));
                        break;
                    case "focus":
                        el.SetFocus();
                        break;
                    case "scroll_into_view":
                        if (!el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out p)) throw new Exception("it can't be scrolled into view");
                        ((ScrollItemPattern)p).ScrollIntoView();
                        break;
                    default:
                        throw new Exception("action: invoke, toggle, expand, collapse, select, set_value, focus or scroll_into_view");
                }
            }
            catch (ElementNotAvailableException) { throw new Exception("stale: it's gone"); }
            try { reply["element"] = Describe(el); } catch (Exception) { reply["element"] = null; } // a button that closed its window
        }
    }
}
