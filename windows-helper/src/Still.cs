// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One still of a part of the screen as a JPEG data URL, for Flick's animation to bend (shared/flick-window.js). Taken only
// when one starts, off the input thread, and nothing of it is kept.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;

namespace MacShare
{
    static class Still
    {
        public static string Take(int x, int y, int w, int h)
        {
            if (w < 1 || h < 1 || w > 8192 || h > 8192) return "";
            using (Bitmap b = new Bitmap(w, h, PixelFormat.Format24bppRgb))
            using (MemoryStream m = new MemoryStream())
            {
                using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, b.Size);
                b.Save(m, ImageFormat.Jpeg);
                return "data:image/jpeg;base64," + Convert.ToBase64String(m.GetBuffer(), 0, (int)m.Length);
            }
        }
    }
}
