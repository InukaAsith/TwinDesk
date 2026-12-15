// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Text on a picture for the plugins (shared/plugin-ocr.js, capability `screen`): Windows' own OCR
// (Windows.Media.Ocr), in the languages of the person's profile unless one is asked for.
//   ocr {path, lang?} -> {language, width, height, lines: [{text, x, y, w, h, words: [{text, x, y, w, h}]}]}
// path: a PNG the plugin host wrote (and deletes); boxes in that picture's pixels.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace MacShare
{
    static class Ocr
    {
        public static void Read(Dictionary<string, object> c, Dictionary<string, object> reply)
        {
            string path = Json.Str(c, "path", "");
            if (path == "" || !File.Exists(path)) throw new Exception("no picture");
            byte[] bytes = File.ReadAllBytes(path);
            InMemoryRandomAccessStream stream = new InMemoryRandomAccessStream();
            stream.WriteAsync(bytes.AsBuffer()).AsTask().Wait();
            stream.Seek(0);
            BitmapDecoder dec = BitmapDecoder.CreateAsync(stream).AsTask().Result;
            SoftwareBitmap bmp = dec.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied).AsTask().Result;
            if (bmp.PixelWidth > OcrEngine.MaxImageDimension || bmp.PixelHeight > OcrEngine.MaxImageDimension)
                throw new Exception("the picture is larger than OCR takes (" + OcrEngine.MaxImageDimension + " px a side)");
            string lang = Json.Str(c, "lang", "");
            OcrEngine eng = lang != "" ? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language(lang)) : OcrEngine.TryCreateFromUserProfileLanguages();
            if (eng == null) throw new Exception("no OCR language installed for " + (lang != "" ? lang : "this profile") + " (Settings › Time & language › Language: add its OCR)");
            OcrResult r = eng.RecognizeAsync(bmp).AsTask().Result;
            List<object> lines = new List<object>();
            foreach (OcrLine l in r.Lines)
            {
                List<object> words = new List<object>();
                double x0 = double.MaxValue, y0 = double.MaxValue, x1 = 0, y1 = 0;
                foreach (OcrWord w in l.Words)
                {
                    Windows.Foundation.Rect b = w.BoundingRect;
                    Dictionary<string, object> wd = new Dictionary<string, object>();
                    wd["text"] = w.Text;
                    wd["x"] = (int)Math.Round(b.X); wd["y"] = (int)Math.Round(b.Y);
                    wd["w"] = (int)Math.Round(b.Width); wd["h"] = (int)Math.Round(b.Height);
                    words.Add(wd);
                    x0 = Math.Min(x0, b.X); y0 = Math.Min(y0, b.Y);
                    x1 = Math.Max(x1, b.X + b.Width); y1 = Math.Max(y1, b.Y + b.Height);
                }
                if (words.Count == 0) continue;
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["text"] = l.Text;
                d["x"] = (int)Math.Round(x0); d["y"] = (int)Math.Round(y0);
                d["w"] = (int)Math.Round(x1 - x0); d["h"] = (int)Math.Round(y1 - y0);
                d["words"] = words;
                lines.Add(d);
            }
            reply["language"] = eng.RecognizerLanguage.LanguageTag;
            reply["width"] = bmp.PixelWidth;
            reply["height"] = bmp.PixelHeight;
            reply["lines"] = lines;
        }
    }
}
