// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../mac/grid.h"
#include <iostream>
#include <iomanip>
int main() {
  td::Rect4 a;
  int i, count;
  double x, y;
  while (std::cin >> a.x >> a.y >> a.w >> a.h >> i >> count >> x >> y) {
    auto r = td::grid(a,i,count);
    double u, v;
    if (!td::Hands::spot(x,y,{double(a.w),double(a.h),1920,1080},u,v)) u = v = -1;
    std::cout << std::setprecision(17) << r.x << ' ' << r.y << ' ' << r.w << ' ' << r.h << ' ' << u << ' ' << v << '\n';
  }
}
