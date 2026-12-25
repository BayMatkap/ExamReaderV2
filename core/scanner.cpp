#include "scanner.hpp"
#include <opencv2/calib3d.hpp>
#include <opencv2/features2d.hpp>
#include <opencv2/imgcodecs.hpp>
#include <opencv2/imgproc.hpp>
#include <algorithm>
#include <cmath>
#include <sstream>

namespace exam {
using namespace cv;
using Quad = std::vector<Point2f>;
static const Size size(760,1060);
static const Size canvas(2048,2896);
static const Quad corners{{0,0},{759,0},{759,1059},{0,1059}};

static int percentile(const Mat& gray, double fraction) {
    int hist[256]{};
    for(int y=0;y<gray.rows;++y) {
        auto p=gray.ptr<uchar>(y);
        for(int x=0;x<gray.cols;++x) ++hist[p[x]];
    }
    int n=int(gray.total()*fraction);
    for(int i=0;i<256;++i) if((n-=hist[i])<=0) return i;
    return 255;
}

// The sheet and the desk may touch in a binary mask. Look for two long
// opposite edges, then measure where the paper ends on BOTH sides.
static double edgeStrength(const Mat& sm, Point2f a, Point2f b, Point2f inward,
                           float start, float stop, float radius=3) {
    double total=0;
    for(int i=0;i<24;++i) {
        Point2f p=a+(b-a)*(start+(stop-start)*(i+.5f)/24);
        Point inside=p+inward*radius, outside=p-inward*radius;
        Rect bounds({},sm.size());
        if(bounds.contains(inside) && bounds.contains(outside))
            total+=std::clamp(int(sm.at<uchar>(inside))-sm.at<uchar>(outside),-20,40);
    }
    return total/24;
}

// A printed box has a strong immediate edge, but the paper resumes
// beyond its stroke. Probe several distances normal to all four sides.
static bool outerSheet(const Mat& sm, const Quad& q) {
    const Rect bounds({},sm.size());
    const float width=float((norm(q[1]-q[0])+norm(q[3]-q[2]))*.5);
    int strong=0;
    for(int i=0;i<4;++i) {
        Point2f a=q[i], b=q[(i+1)%4], inward(a.y-b.y,b.x-a.x);
        inward*=width/norm(inward);
        int supported=0, sampled=0;
        for(int j=0;j<32;++j) {
            Point2f p=a+(b-a)*((j+2.5f)/36);
            int paper=0, surround=-1;
            for(float f:{.025f,.05f,.08f}) {
                Point x=p+inward*f;
                if(bounds.contains(x)) paper=std::max(paper,int(sm.at<uchar>(x)));
            }
            for(float f:{.025f,.055f,.09f,.14f,.18f}) {
                Point x=p-inward*f;
                if(!bounds.contains(x)) break;
                surround=std::max(surround,int(sm.at<uchar>(x)));
            }
            if(surround<0) continue;
            ++sampled;
            if(paper-surround>=std::max(8,paper/20)) ++supported;
        }
        // Allow one partially obscured side (a hand, or a second sheet).
        if(sampled<10 || supported*5<sampled) return false;
        if(supported*2>=sampled) ++strong;
    }
    return strong>=3;
}

static Quad pairedEdges(const Mat& sm, int peak, double& contrast) {
    std::vector<Vec4f> lines;
    createLineSegmentDetector(LSD_REFINE_NONE)->detect(sm,lines);
    Quad best;
    double high=0;
    for(size_t i=0;i<lines.size();++i) {
        auto l=lines[i];
        Point2f a(l[0],l[1]), d(l[2],l[3]);
        const double length=norm(a-d);
        if(length<.34*std::max(sm.rows,sm.cols)) continue;
        if(a.x+a.y>d.x+d.y) std::swap(a,d);
        for(size_t j=i+1;j<lines.size();++j) {
            auto m=lines[j];
            Point2f b(m[0],m[1]), c(m[2],m[3]);
            if((c-b).dot(d-a)<0) std::swap(b,c);
            double other=norm(c-b), width=(norm(a-b)+norm(c-d))*.5;
            if(other<.74*length || length<.74*other || width<.52*length ||
               width>.9*length || (c-b).dot(d-a)<.96*other*length) continue;
            Quad q{a,b,c,d};
            if(contourArea(q,true)<0) q={b,a,d,c};
            // Independently probe near each endpoint. A bowed short edge
            // need not agree with a straight line through its midpoint.
            bool valid=true;
            double sum=0;
            const Quad base=q;
            for(int k=0;k<4;++k) {
                Point2f u=base[k^3]-base[k];
                u*=1/norm(u);
                if(std::abs(u.dot(base[k^1]-base[k]))>.28*width) { valid=false; break; }
                double strength=0;
                int shift=0;
                for(int t=-int(.1*length);t<=int(.035*length);++t) {
                    auto a=base[k]+u*t, b=base[k^1]+u*t;
                    double narrow=edgeStrength(sm,a,b,u,.025f,.16f);
                    double wide=edgeStrength(sm,a,b,u,.025f,.16f,11);
                    if(narrow<.43*wide) continue;
                    double s=narrow-.38*std::abs(t);
                    if(s>strength) { strength=s; shift=t; }
                }
                q[k]+=u*shift;
                if(strength<5 || !Rect(4,4,sm.cols-8,sm.rows-8).contains(q[k])) {
                    valid=false; break;
                }
                sum+=strength;
            }
            if(!valid) continue;
            for(int k:{0,1}) {
                Point2f u=q[k^1]-q[k];
                double s=edgeStrength(sm,q[k],q[k^3],u*(1/norm(u)),.04f,.96f);
                if(s<10) valid=false;
                sum+=2*s;
            }
            double score=contourArea(q)*(1+sum/640.);
            if(!valid || !isContourConvex(q) || contourArea(q,true)<=0 ||
               score<=high || sum<8*15 || !outerSheet(sm,q)) continue;
            Mat patch;
            Mat h=getPerspectiveTransform(q,Quad{{0,0},{63,0},{63,89},{0,89}});
            warpPerspective(sm,patch,h,{64,90});
            if(mean(patch)[0]<.58*peak) continue;
            high=score;
            best=q;
            contrast=sum/8;
        }
    }
    return best;
}

static Result detect(const Mat& gray, bool live) {
    Result r;
    double scale=std::min(1.,(live?640.:960.)/std::max(gray.rows,gray.cols));
    Mat sm,edges,otsu;
    resize(gray,sm,{},scale,scale,INTER_AREA);
    GaussianBlur(sm,sm,{5,5},0);
    int peak=percentile(sm,.97);
    auto pair=pairedEdges(sm,peak,r.contrast);
    if(!pair.empty()) {
        for(auto p:pair) r.corners.emplace_back(float((p.x+.5)/scale-.5),float((p.y+.5)/scale-.5));
        r.status=contourArea(pair)<sm.total()*.16?"distance":"ok";
        return r;
    }
    Canny(sm,edges,25,75);
    morphologyEx(edges,edges,MORPH_CLOSE,Mat::ones(5,5,CV_8U));
    threshold(sm,otsu,0,255,THRESH_OTSU);
    std::vector<Mat> masks{edges,otsu};
    // A sharp shadow can look like a fourth edge. Search below the bright half too.
    Mat dim=sm>peak*.28;
    morphologyEx(dim,dim,MORPH_OPEN,Mat::ones(9,9,CV_8U));
    masks.push_back(dim);
    // Otsu can split dark print from a light desk instead of finding the sheet.
    // Also search brightness levels closer to the paper, including on live frames.
    for(double f:{.60,.67,.72,.76,.81,.88,.93}) {
        Mat m=sm>peak*f;
        const int width=live?7:13;
        morphologyEx(m,m,MORPH_OPEN,Mat::ones(width,width,CV_8U));
        masks.push_back(m);
    }
    double best=0;
    std::vector<Quad> boundaries;
    for(auto& mask:masks) {
        std::vector<std::vector<Point>> contours;
        const int mode=mask.data==edges.data?RETR_LIST:RETR_EXTERNAL;
        findContours(mask,contours,mode,CHAIN_APPROX_SIMPLE);
        for(auto& c:contours) {
            double a=contourArea(c);
            if(a<sm.total()*.055) continue;
            std::vector<Point> hull,q;
            convexHull(c,hull);
            approxPolyDP(hull,q,.022*arcLength(hull,true),true);
            if(q.size()!=4 || !isContourConvex(q) || a<.83*contourArea(q)) continue;
            if(contourArea(q,true)<0) std::reverse(q.begin(),q.end());
            double len[4];
            bool cut=false;
            for(int i=0;i<4;++i) {
                auto p=q[i];
                cut |= p.x<3 || p.y<3 || p.x>=sm.cols-3 || p.y>=sm.rows-3;
                len[i]=norm(q[(i+1)%4]-p);
            }
            auto mm=std::minmax_element(len,len+4);
            if(cut || *mm.first<(live?65:100) || *mm.second>3*(*mm.first)) continue;
            if(len[0]+len[2]>len[1]+len[3]) std::rotate(q.begin(),q.begin()+3,q.end());
            // Keep a consistent starting corner across frames, also for upside-down pages.
            if(q[0].y+q[0].x>q[2].y+q[2].x) std::rotate(q.begin(),q.begin()+2,q.end());
            Mat paper=Mat::zeros(sm.size(),CV_8U),inside,outside,band=Mat::ones(17,17,CV_8U);
            fillConvexPoly(paper,q,255);
            if(mean(sm,paper)[0]<peak*.58) continue;
            erode(paper,inside,band);
            dilate(paper,outside,band);
            double contrast=mean(sm,paper-inside)[0]-mean(sm,outside-paper)[0];
            Quad reduced(q.begin(),q.end());
            if(!outerSheet(sm,reduced)) continue;
            double score=a*(1+std::clamp(contrast,0.,80.)/160.);
            Quad points;
            for(auto p:q) points.emplace_back(float((p.x+.5)/scale-.5),float((p.y+.5)/scale-.5));
            if(contrast>10) boundaries.push_back(points);
            if(score<=best) continue;
            best=score;
            r.contrast=contrast;
            r.corners=points;
        }
    }
    if(!r.corners.empty()) r.status=r.contrast<20?"contrast":
        contourArea(r.corners)<gray.total()*.16?"distance":"ok";
    if(r.status=="ok") {
        const Quad& p=r.corners;
        double aspect=(norm(p[1]-p[2])+norm(p[3]-p[0]))/(norm(p[0]-p[1])+norm(p[2]-p[3]));
        // A hull can join a desk edge to a block of text. Require an
        // outside-to-inside transition along every side of the fallback.
        for(int i=0;i<4;++i) {
            Point2f a=p[i]*scale, b=p[(i+1)%4]*scale;
            Point2f u(a.y-b.y,b.x-a.x);
            u*=1/norm(u);
            double support=0;
            for(int offset=-4;offset<=4;++offset)
            {
                auto x=a+u*offset, y=b+u*offset;
                double narrow=edgeStrength(sm,x,y,u,.08f,.92f);
                if(narrow>=.43*edgeStrength(sm,x,y,u,.08f,.92f,11))
                    support=std::max(support,narrow);
            }
            if(support<7 || aspect<1.14) {
                r.status="corners";
                r.corners.clear();
                return r;
            }
        }
        if(aspect>1.95) r.status="shadow";
        for(auto& outer:boundaries) {
            if(contourArea(outer)<1.15*contourArea(p)) continue;
            Quad intersection;
            if(intersectConvexConvex(p,outer,intersection)>.94*contourArea(p)) {
                r.status="shadow";
                break;
            }
        }
    }
    return r;
}

static Mat rectify(const Mat& gray, Result& r, bool live, Mat& transform) {
    if(r.status!="ok") return {};
    Mat page,lap;
    transform=getPerspectiveTransform(r.corners,corners);
    if(live) transform.rowRange(0,2)*=.5;
    if(live) warpPerspective(gray,page,transform,Size(380,530));
    else {
        // Integrate over a pixel footprint instead of sampling a single
        // pixel of a high resolution photo (printer stripes and noise).
        Mat large, twice=transform.clone();
        twice.rowRange(0,2)*=2;
        warpPerspective(gray,large,twice,size*2);
        resize(large,page,size,0,0,INTER_AREA);
    }
    int d=live?10:20;
    Mat inner=page(Rect(d,d,page.cols-2*d,page.rows-2*d));
    Laplacian(inner,lap,CV_32F);
    Scalar avg,dev;
    meanStdDev(lap,avg,dev);
    r.sharpness=dev[0]*dev[0];
    Mat tiles;
    resize(inner,tiles,Size(6,8),0,0,INTER_AREA);
    double lo=percentile(tiles,.10), hi=percentile(tiles,.90);
    if(hi<110 || lo<.61*hi) r.status="shadow";
    else if(r.sharpness<(live?40:12)) r.status="blur";
    else if(hi-percentile(inner,.01)<32) r.status="contrast";
    return page;
}

Result preview(const Mat& gray) {
    Result r=detect(gray,true);
    Mat t;
    rectify(gray,r,true,t);
    return r;
}

static bool validTrackedQuad(const Quad& q, Size image) {
    if(q.size()!=4 || !isContourConvex(q) || contourArea(q,true)<.16*image.area())
        return false;
    for(auto p:q)
        if(!Rect2f(4,4,image.width-8,image.height-8).contains(p)) return false;
    return true;
}

// Fit lines from edge transitions in narrow strips around the predicted page.
static Quad measureEdges(const Mat& sm, const Quad& predicted, int& found) {
    Vec4f lines[4];
    const Rect bounds({},sm.size());
    for(int side=0;side<4;++side) {
        const auto a=predicted[side], b=predicted[(side+1)%4];
        Point2f inward(a.y-b.y,b.x-a.x);
        inward*=1/norm(inward);
        Quad samples;
        int first=20, last=-1;
        for(int j=0;j<20;++j) {
            const auto p=a+(b-a)*(.07f+.86f*j/19);
            double best=8;
            int shift=0;
            for(int t=-12;t<=12;++t) {
                const Point inside=p+inward*(t+3), outside=p+inward*(t-3);
                if(!bounds.contains(inside) || !bounds.contains(outside)) continue;
                const double score=sm.at<uchar>(inside)-sm.at<uchar>(outside)-.9*std::abs(t);
                if(score>best) { best=score; shift=t; }
            }
            if(best>8) {
                samples.push_back(p+inward*shift);
                first=std::min(first,j);
                last=j;
            }
        }
        if(samples.size()<10 || last-first<13) continue;
        fitLine(samples,lines[side],DIST_HUBER,0,.01,.01);
        const auto& line=lines[side];
        const Point2f direction(line[0],line[1]), origin(line[2],line[3]);
        int consistent=0;
        for(auto p:samples) if(std::abs(direction.cross(p-origin))<3.5) ++consistent;
        if(consistent<10 || consistent<.7*samples.size()) continue;
        ++found;
    }
    if(found!=4) return {};
    Quad q;
    for(int i=0;i<4;++i) {
        const auto a=lines[(i+3)%4], b=lines[i];
        const Point2f u(a[0],a[1]), v(b[0],b[1]), p(a[2],a[3]), r(b[2],b[3]);
        const double cross=u.cross(v);
        if(std::abs(cross)<.35) return {};
        const auto corner=p+u*float((r-p).cross(v)/cross);
        if(norm(corner-predicted[i])>20) return {};
        q.push_back(corner);
    }
    return q;
}

static bool paperAtFrameBorder(const Mat& sm, const Quad& q) {
    const Rect bounds({},sm.size());
    for(int side=0;side<4;++side) {
        const auto a=q[side], b=q[(side+1)%4];
        Point2f inward(a.y-b.y,b.x-a.x);
        inward*=1/norm(inward);
        int continuous=0;
        for(int j=0;j<11;++j) {
            const auto p=a+(b-a)*(.16f+.68f*j/10);
            const Point inside=p+inward*16;
            if(!bounds.contains(inside)) continue;
            const int paper=sm.at<uchar>(inside);
            if(paper<105) continue;
            bool reachesBorder=true;
            for(int d=0;d<sm.cols+sm.rows;d+=4) {
                const Point x=p-inward*d;
                if(!bounds.contains(x)) break;
                if(sm.at<uchar>(x)<paper-std::max(9,paper/18)) {
                    reachesBorder=false;
                    break;
                }
            }
            if(reachesBorder) ++continuous;
        }
        if(continuous>=8) return true;
    }
    return false;
}

// The live image may be too small to identify a sheet. Only veto a candidate
// when distinctive template print has a coherent fit that places the real
// sheet well outside the proposed border. Final identity is checked at capture.
bool PageTracker::printFits(const Mat& gray, const Quad& page) {
    if(referenceDescriptors.empty()) return true;
    const Quad target{{0,0},{359,0},{359,507},{0,507}};
    Mat flat, descriptors;
    std::vector<KeyPoint> points;
    warpPerspective(gray,flat,getPerspectiveTransform(page,target),Size(360,508));
    ORB::create(360)->detectAndCompute(flat,noArray(),points,descriptors);
    if(descriptors.rows<16) return true;
    std::vector<std::vector<DMatch>> matches;
    BFMatcher(NORM_HAMMING).knnMatch(referenceDescriptors,descriptors,matches,2);
    Quad a,b;
    std::vector<bool> used(points.size());
    for(const auto& pair:matches) {
        if(pair.size()!=2 || pair[0].distance>=.71*pair[1].distance || used[pair[0].trainIdx])
            continue;
        used[pair[0].trainIdx]=true;
        a.push_back(referencePoints[pair[0].queryIdx].pt);
        b.push_back(points[pair[0].trainIdx].pt);
    }
    if(a.size()<18) return true;
    Mat inliers;
    auto affine=estimateAffinePartial2D(a,b,inliers,RANSAC,3,1000);
    if(affine.empty() || countNonZero(inliers)<std::max(16.,.72*a.size())) return true;
    Quad spread;
    for(size_t i=0;i<a.size();++i) if(inliers.at<uchar>(int(i))) spread.push_back(a[i]);
    auto span=boundingRect(spread);
    if(span.width<110 || span.height<155) return true;
    const double zoom=std::hypot(affine.at<double>(0,0),affine.at<double>(1,0));
    // The saved flat template can have margins. Read its nominal sheet
    // area before comparing scale with a newly detected quadrilateral.
    return zoom>.78 && zoom<1.23;
}

Result PageTracker::update(const Mat& gray, double now, const std::string& flatReference) {
    if(gray.size()!=frameSize || now<=measuredAt || now-measuredAt>maxGapMs) {
        corners.clear();
        velocity.clear();
        if(gray.size()!=frameSize || now<=measuredAt) ambiguousBoundary.clear();
    }
    frameSize=gray.size();
    Quad predicted=corners;
    const double scale=std::min(1.,640./std::max(gray.rows,gray.cols));
    for(size_t i=0;i<predicted.size();++i) {
        const auto motion=velocity[i]*float(now-measuredAt);
        predicted[i]=(predicted[i]+motion*float(std::min(1.,8./(scale*std::max(1.,norm(motion))))))*scale;
    }

    int edges=0;
    Result result;
    Mat small;
    const bool predictedOutside=!predicted.empty() &&
        !validTrackedQuad(predicted,Size(cvRound(gray.cols*scale),cvRound(gray.rows*scale)));
    if(!predicted.empty() && !predictedOutside) {
        resize(gray,small,{},scale,scale,INTER_AREA);
        GaussianBlur(small,small,{5,5},0);
        auto measured=measureEdges(small,predicted,edges);
        if(now-checkedAt<fullScanMs && validTrackedQuad(measured,small.size()) &&
           outerSheet(small,measured)) {
            for(auto p:measured) result.corners.push_back(p*float(1/scale));
            result.status="ok";
            Mat transform;
            rectify(gray,result,true,transform);
        }
    }

    if(result.status!="ok") {
        // Try a fresh detection after movement, ambiguity or periodic expiry.
        result=preview(gray);
        if(result.corners.empty()) ambiguousBoundary.clear();
        if(result.status=="ok" && !ambiguousBoundary.empty()) {
            Quad intersection;
            const double area=intersectConvexConvex(ambiguousBoundary,result.corners,intersection);
            const double combined=contourArea(result.corners)+contourArea(ambiguousBoundary)-area;
            if(area>.96*combined) result.status="corners";
            else ambiguousBoundary.clear();
        }
        if(result.status=="ok" && !flatReference.empty()) {
            if(flatReference!=referencePath) {
                referencePath=flatReference;
                referenceDescriptors.release();
                referencePoints.clear();
                const auto image=imread(flatReference,IMREAD_REDUCED_GRAYSCALE_4);
                if(image.size()==Size(512,724)) {
                    Mat flat;
                    resize(image(Rect(31,44,450,636)),flat,Size(360,508),0,0,INTER_AREA);
                    ORB::create(360)->detectAndCompute(flat,noArray(),referencePoints,referenceDescriptors);
                }
            }
            if(!printFits(gray,result.corners)) result.status="corners";
        }
        if(result.status=="ok") {
            if(!corners.empty()) {
                auto closest=result.corners;
                double best=1e12;
                for(int shift=0;shift<4;++shift) {
                    double distance=0;
                    for(int k=0;k<4;++k)
                        distance+=norm(corners[k]-result.corners[(k+shift)%4]);
                    if(distance<best) {
                        best=distance;
                        for(int k=0;k<4;++k) closest[k]=result.corners[(k+shift)%4];
                    }
                }
                result.corners=closest;
                // If several old edges are still present, a new contour
                // that jumps away on just one side can be a shadow line.
                double jump=0;
                for(int k=0;k<4;++k)
                    jump=std::max(jump,norm(predicted[k]-closest[k]*float(scale)));
                if(edges>=2 && jump>22) {
                    ambiguousBoundary=result.corners;
                    result.status="corners";
                } else if(best*scale>140) corners.clear();
            }
            if(result.status=="ok") checkedAt=now;
        }
    }
    if(result.status=="ok") {
        velocity.assign(4,{});
        if(!corners.empty() && now>measuredAt)
            for(size_t i=0;i<4;++i)
                velocity[i]=(result.corners[i]-corners[i])*float(.55/(now-measuredAt));
        corners=result.corners;
        measuredAt=now;
    } else if(!predictedOutside && !corners.empty() && now-measuredAt<=holdMs &&
              !paperAtFrameBorder(small,predicted) &&
              (edges>=2 || !result.corners.empty())) {
        result.status="holding";
        result.corners=corners;
    } else {
        corners.clear();
        velocity.clear();
        result.corners.clear();
    }
    return result;
}

struct Page {
    Result result;
    Mat image, transform, descriptors;
    std::vector<KeyPoint> points;
    bool cropped = false;
    explicit Page(const Mat& color, const Mat& mask=Mat(), bool croppedScan=false)
        : cropped(croppedScan) {
        Mat gray;
        cvtColor(color,gray,COLOR_BGR2GRAY);
        if(croppedScan) {
            if(gray.cols<2 || gray.rows<2) { result.status="file"; return; }
            result.status="ok";
            result.corners={{0,0},{float(gray.cols-1),0},{float(gray.cols-1),float(gray.rows-1)},{0,float(gray.rows-1)}};
            const double sx=double(size.width)/gray.cols, sy=double(size.height)/gray.rows;
            transform=(Mat_<double>(3,3)<<sx,0,.5*(sx-1), 0,sy,.5*(sy-1), 0,0,1);
            resize(gray,image,size,0,0,
                   (gray.cols>size.width || gray.rows>size.height)?INTER_AREA:INTER_LINEAR);
        } else {
            result=detect(gray,false);
            image=rectify(gray,result,false,transform);
        }
        if(result.status!="ok") return;
        SIFT::create(2400,3,.025)->detectAndCompute(image,mask,points,descriptors);
        if(points.size()<12) result.status="detail";
    }
};

static Mat ink(const Mat& image) {
    Mat out;
    adaptiveThreshold(image,out,255,ADAPTIVE_THRESH_GAUSSIAN_C,THRESH_BINARY_INV,19,12);
    return out;
}

static bool verifyPrint(const Mat& printed, const Mat& nearby, Result& result) {
    const int total=countNonZero(printed);
    if(total==0) return false;
    int covered=0, gaps=0;
    // Keep the global transform for the saved image. Allow a small local
    // translation when comparing print to tolerate lens and paper curvature.
    const int maxShift=6;
    for(int y=0;y<printed.rows;y+=100) for(int x=0;x<printed.cols;x+=100) {
        const Rect tile(x,y,std::min(100,printed.cols-x),std::min(100,printed.rows-y));
        const Mat expected=printed(tile);
        const int count=countNonZero(expected);
        if(count==0) continue;
        int best=countNonZero(expected&nearby(tile));
        if(count>=150 && best<.97*count) {
            for(int dy=-maxShift;dy<=maxShift;dy+=2) for(int dx=-maxShift;dx<=maxShift;dx+=2) {
                const Rect shifted(tile.x+dx,tile.y+dy,tile.width,tile.height);
                if(shifted.x<0 || shifted.y<0 ||
                   shifted.br().x>nearby.cols || shifted.br().y>nearby.rows) continue;
                best=std::max(best,countNonZero(expected&nearby(shifted)));
            }
        }
        covered+=best;
        if(count>=150 && best<.90*count) ++gaps;
    }
    result.overlap=double(covered)/total;
    if(result.overlap>=.94 && (gaps<3 || result.overlap>=.97)) return true;

    // Real recaptures can lose fine ink detail. Require substantially stronger
    // and more widely distributed feature support before tolerating this loss.
    return result.overlap>=.88 && result.inliers>=100 &&
           result.inliers>=.90*result.matches && result.coverage>=.40;
}

static void match(Page& src, const Page& dst, const Mat& mask) {
    auto& r=src.result;
    r.status="mismatch";
    std::vector<std::vector<DMatch>> pairs;
    BFMatcher().knnMatch(dst.descriptors,src.descriptors,pairs,2);
    std::vector<DMatch> unique(src.points.size());
    for(auto& pair:pairs) if(pair.size()==2) {
        const auto& m=pair[0];
        auto& old=unique[m.trainIdx];
        if(m.distance<.76*pair[1].distance && m.distance<old.distance) old=m;
    }
    Quad a,b,support;
    for(auto& m:unique) if(m.trainIdx>=0) {
        a.push_back(src.points[m.trainIdx].pt);
        b.push_back(dst.points[m.queryIdx].pt);
    }
    r.matches=int(a.size());
    if(r.matches<12) return;
    Mat flags;
    Mat residual=findHomography(a,b,RANSAC,4,flags);
    if(residual.empty() || !checkRange(residual)) return;
    for(int i=0;i<r.matches;++i) if(flags.at<uchar>(i)) support.push_back(b[i]);
    r.inliers=int(support.size());
    if(r.inliers<12 || r.inliers<.45*r.matches) return;
    Quad hull,projected;
    convexHull(support,hull);
    r.coverage=contourArea(hull)/size.area();
    r.status="alignment";
    if(r.coverage<.12 || boundingRect(support).height<.43*size.height) {
        r.reason="support";
        return;
    }
    // A tight RANSAC fit can favour a single bent section. Refit from
    // wider consensus only when many independently matched features exist.
    if(r.inliers>=200 && r.coverage>=.25) {
        Mat widerFlags;
        Mat wider=findHomography(a,b,RANSAC,8,widerFlags,3000,.999);
        if(!wider.empty() && checkRange(wider) && countNonZero(widerFlags)>1.08*r.inliers) {
            Quad trial, close;
            perspectiveTransform(a,trial,wider);
            for(int i=0;i<r.matches;++i)
                if(norm(trial[i]-b[i])<=4) close.push_back(b[i]);
            if(close.size()>=.90*r.inliers) {
                Quad spread;
                convexHull(close,spread);
                if(contourArea(spread)>=contourArea(hull)) {
                    residual=wider;
                    r.coverage=contourArea(spread)/size.area();
                    r.inliers=int(close.size());
                    for(int i=0;i<r.matches;++i) flags.at<uchar>(i)=norm(trial[i]-b[i])<=4;
                }
            }
        }
    }
    Quad estimates;
    perspectiveTransform(a,estimates,residual);
    std::vector<double> distances;
    for(int i=0;i<r.matches;++i) if(flags.at<uchar>(i))
        distances.push_back(norm(estimates[i]-b[i]));
    std::sort(distances.begin(),distances.end());
    r.error90=distances[size_t(.9*distances.size())];
    const bool strong=r.inliers>=250 && r.inliers>=.60*r.matches && r.coverage>=.35;
    if(r.error90>(strong?3.9:3.6)) { r.reason="distortion"; return; }
    perspectiveTransform(corners,projected,residual);
    if(!isContourConvex(projected) || contourArea(projected,true)<=0) return;
    double displacement=1e9;
    for(int i=0;i<4;++i) {
        double worst=0;
        for(int j=0;j<4;++j) worst=std::max(worst,norm(projected[j]-corners[(i+j)%4]));
        displacement=std::min(displacement,worst);
    }
    r.displacement=displacement;
    // ML Kit crops each sheet independently, so outer corners shift more than
    // the paired detector while answerArea still enforces full content coverage.
    const double maxDisplacement=(src.cropped && dst.cropped) ? (strong ? 150 : 105) : (strong ? 92 : 72);
    if(displacement>maxDisplacement) { r.reason="boundary"; return; }
    Mat aligned,paper,nearby;
    warpPerspective(src.image,aligned,residual,size);
    GaussianBlur(dst.image,paper,{41,41},0);
    // Require dark, locally distinct printed strokes on the blank.
    // Faint background streaks and ML Kit-enhanced bleed-through should not be
    // treated as mandatory print when the page has strong ink-to-paper contrast.
    const int p90=percentile(dst.image,.9);
    const int darkInk=percentile(dst.image,.005);
    Mat paperF, dstF;
    paper.convertTo(paperF,CV_32F);
    dst.image.convertTo(dstF,CV_32F);
    Mat dynamicThresh=paperF-.50f*max(paperF-float(darkInk),0.f);
    Mat cutoff=min(.78f*paperF,dynamicThresh);
    Mat baseMask=ink(dst.image)&mask&(paper>.65*p90);
    Mat printed=baseMask&(dstF<cutoff);
    if(countNonZero(printed)<1200) printed=baseMask&(dst.image<.78*paper);
    dilate(ink(aligned),nearby,Mat::ones(5,5,CV_8U));
    if(countNonZero(printed)<600 || (!verifyPrint(printed,nearby,r) &&
       !(strong && r.overlap>=.93 && r.error90<=3.2))) {
        r.status="mismatch";
        return;
    }
    r.matrix=dst.transform.inv()*residual*src.transform;
    r.status="ok";
}

// A photocopy can be printed askew. Find the small rotation that concentrates
// printed ink into horizontal rows. Always derive it from the blank.
static Mat pagePlane(const Page& reference, Result& r) {
    Mat strokes=ink(reference.image)&(reference.image<.76*percentile(reference.image,.9));
    std::vector<Point> pixels;
    findNonZero(strokes(Rect(30,35,700,990)),pixels);
    double best=0, base=0;
    for(int step=-40;step<=40;++step) {
        double slope=std::tan(step*CV_PI/1800);
        int rows[1060]{};
        for(auto p:pixels) ++rows[cvRound(35+p.y-slope*(p.x-350))];
        double score=0;
        for(int y=1;y<1060;++y) score+=rows[y]*(rows[y]+rows[y-1]);
        if(step==0) base=score;
        if(score>best) { best=score; r.angle=step*.1; }
    }
    if(best<base*1.04 || pixels.size()<600) r.angle=0;
    Mat rotate=Mat::eye(3,3,CV_64F);
    getRotationMatrix2D({1024,1448},r.angle,1).copyTo(rotate.rowRange(0,2));
    // Leave space around the nominal 1800 x 2546 page for print offsets.
    Mat scale=(Mat_<double>(3,3)<<1800./759,0,124, 0,2546./1059,175, 0,0,1);
    return rotate*scale*reference.transform;
}

static Mat readingCopy(const Mat& color) {
    Mat gray,paper,background;
    cvtColor(color,gray,COLOR_BGR2GRAY);
    GaussianBlur(gray,gray,{3,3},.8);
    // Estimate illumination on a reduced copy. Retain continuous tones for
    // light pencil, discount sustained vertical streaks in the background.
    resize(gray,paper,{},.25,.25,INTER_AREA);
    morphologyEx(paper,paper,MORPH_CLOSE,Mat::ones(11,11,CV_8U));
    blur(paper,paper,{13,13});
    resize(paper,background,gray.size());
    Mat vertical;
    dilate(gray,vertical,Mat::ones(43,1,CV_8U));
    blur(vertical,vertical,{1,51});
    Mat streak=background-vertical;
    min(streak,32,streak);
    gray+=streak;
    max(background,80,background);
    Mat ratio;
    divide(gray,background,ratio,255,CV_32F);
    ratio.convertTo(gray,CV_8U,2.05,-250);
    return gray;
}

// The OCR rectangles include white margins around the sheet. Check that
// their useful content area, including the bottom answer area, maps back
// into the original photograph and onto the detected sheet.
static bool coversAnswerArea(const Page& source, const Mat& blankPlane,
                             const Page& reference, Size originalSize) {
    const Mat fromReference=blankPlane*reference.transform.inv();
    const Mat toSource=source.result.pageMatrix.inv()*fromReference;
    Quad mapped;
    perspectiveTransform(Quad{{65,45},{694,45},{694,1006},{65,1006}},mapped,toSource);
    if(!isContourConvex(mapped) || !checkRange(Mat(mapped))) return false;
    const Rect2f image(1,1,originalSize.width-2,originalSize.height-2);
    for(auto point:mapped)
        if(!image.contains(point) || pointPolygonTest(source.result.corners,point,true)<0)
            return false;
    return true;
}

static Mat fitSheetToCanvas(const Result& r, const Mat& referencePlane, const Quad& referenceCorners) {
    Quad bounds;
    perspectiveTransform(r.corners,bounds,r.pageMatrix);
    Quad blank;
    perspectiveTransform(referenceCorners,blank,referencePlane);
    bounds.insert(bounds.end(),blank.begin(),blank.end());
    const auto extent=boundingRect(bounds);
    if(Rect(2,2,canvas.width-4,canvas.height-4).contains(extent.tl()) &&
       Rect(2,2,canvas.width-4,canvas.height-4).contains(extent.br())) return {};
    // Keep the original canvas in view, including its template mark coordinates.
    const auto full=extent|Rect(0,0,canvas.width,canvas.height);
    const double scale=std::min(double(canvas.width-8)/full.width,double(canvas.height-8)/full.height);
    return (Mat_<double>(3,3)<<scale,0,(canvas.width-scale*full.width)*.5-scale*full.x,
                              0,scale,(canvas.height-scale*full.height)*.5-scale*full.y,0,0,1);
}

static bool writeReading(const Mat& aligned, Result& r, const std::string& output,
                         const std::vector<double>& starts) {
    const auto stem=output.substr(0,output.find_last_of('.'));
    Mat gray=readingCopy(aligned);
    if(!imwrite(stem+"-read.png",gray)) return false;
    // Prefer a clear gutter before the teacher's heading mark. If ink
    // crosses it, keep overlap so we never cut a line at the mark itself.
    std::vector<int> gaps;
    for(double start:starts) {
        if(!(start>=0 && start<1)) return false;
        int mark=cvRound(start*gray.rows);
        int gap=-1;
        for(int y=mark-14;y>=std::max(6,mark-40);--y) {
            Mat strip=gray(Rect(175,y-6,gray.cols-350,12));
            if(countNonZero(strip<190)<36) { gap=y; break; }
        }
        gaps.push_back(gap);
    }
    for(size_t i=0;i<starts.size();++i) {
        double y=starts[i], next=i+1<starts.size()?starts[i+1]:1.;
        if(!(y>=0 && y<next && next<=1)) return false;
        int top=gaps[i]>=0?gaps[i]:cvFloor(std::max(0.,y-.02)*gray.rows);
        int bottom=i+1<gaps.size() && gaps[i+1]>=0 ? gaps[i+1] :
                   cvCeil(std::min(1.,next+.024)*gray.rows);
        if(bottom<=top) return false;
        Rect rect(0,top,gray.cols,bottom-top);
        if(!imwrite(stem+"-q"+std::to_string(i+1)+".png",gray(rect))) return false;
        r.regions.push_back(rect);
    }
    return true;
}

static bool render(Mat& color, Result& r, const std::string& output,
                   const std::vector<double>& starts, bool student) {
    Quad footprint;
    perspectiveTransform(r.corners,footprint,r.pageMatrix);
    std::vector<Point> polygon;
    for(Point2f p:footprint) {
        if(!Rect2f(1,1,canvas.width-2,canvas.height-2).contains(p)) {
            r.status="alignment";
            r.reason="canvas";
            return false;
        }
        polygon.emplace_back(p);
    }
    if(output.empty()) return true;
    Mat aligned, border(canvas,CV_8U,Scalar(255));
    fillConvexPoly(border,polygon,0);
    warpPerspective(color,aligned,r.pageMatrix,canvas,INTER_LINEAR,BORDER_CONSTANT,Scalar::all(255));
    color.release();
    // Remove only dark desk pixels connected to the outside in a narrow
    // perimeter band. Keep the full colour photo and all interior strokes.
    Mat light,ring;
    cvtColor(aligned,light,COLOR_BGR2GRAY);
    dilate(border,ring,Mat::ones(69,69,CV_8U));
    ring=(ring & (light<.66*percentile(light,.7))) | border;
    floodFill(ring,{0,0},Scalar(128));
    aligned.setTo(Scalar::all(255),ring==128);
    return imwrite(output,aligned,{IMWRITE_JPEG_QUALITY,96}) &&
           (!student || writeReading(aligned,r,output,starts));
}

Result process(const std::string& path,const std::string& blank,const std::string& output,
               const std::vector<double>& starts) {
    Result error;
    error.status="file";
    // IMREAD_COLOR applies the JPEG's EXIF orientation. All subsequent
    // coordinates use that oriented original at its decoded resolution.
    Mat color=imread(path,IMREAD_COLOR);
    if(color.empty()) return error;
    Page src(color);
    src.result.imageSize=color.size();
    if(src.result.status!="ok") return src.result;
    if(blank.empty()) {
        src.result.pageMatrix=pagePlane(src,src.result);
        if(!render(color,src.result,output,{},false) && src.result.status=="ok") return error;
        return src.result;
    }
    Mat mask(size,CV_8U,Scalar(255));
    rectangle(mask,{0,0},{759,1059},Scalar(0),30);
    erode(mask,mask,Mat::ones(9,9,CV_8U));
    Mat reference=imread(blank,IMREAD_COLOR);
    if(reference.empty()) return error;
    Page dst(reference,mask);
    reference.release();
    if(dst.result.status!="ok") { src.result.status="template"; return src.result; }
    match(src,dst,mask);
    if(src.result.status=="ok") {
        const Mat blankPlane=pagePlane(dst,src.result);
        src.result.pageMatrix=blankPlane*src.result.matrix;
        const auto fit=fitSheetToCanvas(src.result,blankPlane,dst.result.corners);
        const bool fits=fit.empty() || (fit.at<double>(0,0)>=.85 &&
            src.result.inliers>=250 && src.result.coverage>=.35 &&
            src.result.overlap>=.97 && src.result.error90<=2.5);
        if(!fits) {
            src.result.status="alignment";
            src.result.reason="canvas";
            return src.result;
        }
        if((!starts.empty() || !fit.empty()) && !coversAnswerArea(src,blankPlane,dst,color.size())) {
            src.result.status="alignment";
            src.result.reason="answerArea";
            return src.result;
        }
        auto outputStarts=starts;
        if(!fit.empty()) {
            src.result.pageMatrix=fit*src.result.pageMatrix;
            for(auto& start:outputStarts)
                start=fit.at<double>(1,1)*start+fit.at<double>(1,2)/canvas.height;
            if(!output.empty()) {
                reference=imread(blank,IMREAD_COLOR);
                dst.result.pageMatrix=fit*blankPlane;
                const auto stem=output.substr(0,output.find_last_of('.'));
                if(reference.empty() || !render(reference,dst.result,stem+"-reference.jpg",{},false))
                    return error;
            }
        }
        if(!render(color,src.result,output,outputStarts,true) && src.result.status=="ok") return error;
    }
    return src.result;
}

Result processScanned(const std::string& path, const std::string& blank, const std::string& output,
                      const std::vector<double>& starts, const std::vector<std::string>& otherBlanks) {
    Result error;
    error.status="file";
    const Mat color=imread(path,IMREAD_COLOR);
    if(color.empty()) return error;
    Page source(color,{},true);
    auto& result=source.result;
    result.imageSize=color.size();
    if(result.status!="ok") return result;

    Mat mask(size,CV_8U,Scalar(255));
    rectangle(mask,{0,0},{759,1059},Scalar(0),34);
    const Mat reference=imread(blank,IMREAD_COLOR);
    if(reference.empty()) { result.status="template"; return result; }
    const Page expected(reference,mask,true);
    if(expected.result.status!="ok") { result.status="template"; return result; }
    match(source,expected,mask);
    if(result.status!="ok") {
        // Distinguish a page scanned out of order from a genuine alignment failure
        // by checking whether it cleanly matches another blank template page.
        if(result.status=="mismatch" || result.status=="alignment") {
            Page candidate=source;
            for(const auto& other:otherBlanks) {
                const Mat alternative=imread(other,IMREAD_COLOR);
                if(alternative.empty()) continue;
                const Page otherPage(alternative,mask,true);
                if(otherPage.result.status!="ok") continue;
                candidate.result=Result{};
                match(candidate,otherPage,mask);
                if(candidate.result.status=="ok") {
                    result.status="mismatch";
                    result.reason="wrongPage";
                    return result;
                }
            }
        }
        return result;
    }

    // A shared form layout can match several templates. Reject candidates
    // when another page has comparable print overlap and feature support.
    Page candidate=source;
    for(const auto& other:otherBlanks) {
        const Mat alternative=imread(other,IMREAD_COLOR);
        if(alternative.empty()) { result.status="template"; return result; }
        const Page otherPage(alternative,mask,true);
        if(otherPage.result.status!="ok") continue;
        candidate.result=Result{};
        match(candidate,otherPage,mask);
        const auto& alternate=candidate.result;
        if(alternate.status=="ok" && alternate.overlap>=result.overlap-.015 &&
           alternate.inliers>=.9*result.inliers) {
            result.status="mismatch";
            result.reason="pageOrder";
            return result;
        }
    }

    const Mat toCanvas=getPerspectiveTransform(expected.result.corners,
        Quad{{0,0},{float(canvas.width-1),0},{float(canvas.width-1),float(canvas.height-1)},{0,float(canvas.height-1)}});
    result.pageMatrix=toCanvas*result.matrix;
    // Match the physical content/answer margins checked by coversAnswerArea() so
    // small ML Kit border crop differences do not reject complete pages, while
    // truncated or clipped answer regions are still caught.
    const float top=starts.empty()?.045f:std::min(.045f,std::max(.025f,float(starts.front())-.015f));
    const float bottom=starts.empty()?.950f:std::min(.955f,std::max(.950f,float(starts.back())+.06f));
    Quad answerArea;
    perspectiveTransform(Quad{{.085f*canvas.width,top*canvas.height},
        {.915f*canvas.width,top*canvas.height},{.915f*canvas.width,bottom*canvas.height},
        {.085f*canvas.width,bottom*canvas.height}},answerArea,result.pageMatrix.inv());
    const Rect2f bounds(0,0,color.cols,color.rows);
    if(!std::all_of(answerArea.begin(),answerArea.end(),[&](Point2f p){return bounds.contains(p);})) {
        result.status="alignment";
        result.reason="answerArea";
        return result;
    }
    if(output.empty()) return result;
    Mat aligned;
    warpPerspective(color,aligned,result.pageMatrix,canvas,INTER_LINEAR,BORDER_CONSTANT,Scalar::all(255));
    if(!imwrite(output,aligned,{IMWRITE_JPEG_QUALITY,96}) || !writeReading(aligned,result,output,starts)) return error;
    if(reference.size()!=canvas) {
        Mat normalized;
        resize(reference,normalized,canvas,0,0,INTER_LINEAR);
        const auto stem=output.substr(0,output.find_last_of('.'));
        if(!imwrite(stem+"-reference.jpg",normalized,{IMWRITE_JPEG_QUALITY,96})) return error;
    }
    return result;
}

std::string Result::json() const {
    std::ostringstream s;
    s.precision(12);
    s<<R"({"status":")"<<status<<R"(","sharpness":)"<<sharpness
     <<R"(,"contrast":)"<<contrast<<R"(,"matches":)"<<matches
     <<R"(,"inliers":)"<<inliers<<R"(,"coverage":)"<<coverage
     <<R"(,"overlap":)"<<overlap<<R"(,"corners":[)";
    for(size_t i=0;i<corners.size();++i)
        s<<(i?",":"")<<corners[i].x<<","<<corners[i].y;
    s<<R"(],"matrix":[)";
    for(size_t i=0;i<matrix.total();++i) s<<(i?",":"")<<matrix.ptr<double>()[i];
    s<<R"(],"reason":")"<<reason<<R"(","displacement":)"<<displacement<<R"(,"angle":)"<<angle<<R"(,"error90":)"<<error90<<R"(,"pageMatrix":[)";
    for(size_t i=0;i<pageMatrix.total();++i) s<<(i?",":"")<<pageMatrix.ptr<double>()[i];
    s<<R"(],"imageWidth":)"<<imageSize.width<<R"(,"imageHeight":)"<<imageSize.height
     <<R"(,"regions":[)";
    for(size_t i=0;i<regions.size();++i) {
        auto q=regions[i];
        s<<(i?",":"")<<"["<<q.x<<","<<q.y<<","<<q.width<<","<<q.height<<"]";
    }
    return s.str()+"]}";
}
}




